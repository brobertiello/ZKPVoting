# Architecture

How ZK Ballot works, from the cryptography up. For the short version, run the
app and open **How it works**.

- [What the system guarantees](#what-the-system-guarantees)
- [The protocol](#the-protocol)
- [Building blocks](#building-blocks)
- [The circuit](#the-circuit)
- [The contract](#the-contract)
- [The browser](#the-browser)
- [The server](#the-server)
- [Trusted setup](#trusted-setup)
- [Costs](#costs)
- [Who can do what](#who-can-do-what)
- [Limitations](#limitations)
- [Tests](#tests)

## What the system guarantees

A public chain makes a good ballot box, because anyone can recount it, and a
poor voting booth, because every transaction names its sender. The design goal
is to keep the first and fix the second.

| Property | Meaning | Mechanism |
| --- | --- | --- |
| Eligibility | Only registered voters can cast a ballot. | The proof shows knowledge of a secret behind a leaf of the voter roll's Merkle tree. |
| One ballot each | A voter cannot vote twice. | Each ballot publishes a nullifier that is fixed by the voter's secret and the election. The contract rejects a repeat. |
| Anonymity | A ballot cannot be linked to the voter who cast it. | The proof is zero-knowledge, and the transaction is sent by a relayer. |
| Integrity | Nobody can alter a ballot in transit. | The candidate index is a public input of the proof. |
| No replay | A ballot cannot be reused in another election. | The election ID, derived from chain ID and contract address, is a public input. |
| Public verifiability | Anyone can check the roll and the count. | All state is on-chain; the Merkle root can be recomputed from the event log. |

What it deliberately does not guarantee is listed under
[Limitations](#limitations).

## The protocol

This is the construction used by [Semaphore](https://semaphore.pse.dev/): prove
membership of a group without revealing which member you are, and publish a
nullifier so the same member cannot act twice.

```mermaid
sequenceDiagram
    participant V as Voter's browser
    participant R as Relayer (Flask server)
    participant E as Election contract

    Note over V,E: Registration
    V->>V: secret s = random field element<br/>commitment C = Poseidon(s)
    V->>E: register(C), sent from the voter's wallet
    E->>E: append C to the Merkle tree

    Note over V,E: Voting (root now frozen)
    V->>E: read all commitments
    V->>V: rebuild tree, check root<br/>N = Poseidon(s, electionId)<br/>Groth16 proof
    V->>R: vote, N, proof
    R->>E: castVote(vote, N, proof)
    E->>E: verify proof against own root and electionId<br/>require N unused, then count
```

1. **Registration.** The election owner lists eligible addresses. Each of those
   wallets sends one transaction carrying a commitment `C = Poseidon(s)` to a
   secret `s` that never leaves the browser. The contract appends `C` to an
   incremental Merkle tree. Who registered is public, as with any voter roll.
2. **Voting.** The owner closes registration. No more leaves can be added, so
   the tree has one root for the whole vote. A voter rebuilds the tree from the
   public list of commitments, finds the path to their own leaf, and generates
   a proof. A relayer submits it.
3. **Counting.** The contract verifies each proof as it arrives and increments
   a public tally. Closing the election stops further ballots.

## Building blocks

**Poseidon.** A hash function designed to be cheap inside arithmetic circuits.
Hashing two field elements costs about 240 constraints, against tens of
thousands for SHA-256. It is used for the commitment, the nullifier, and every
node of the Merkle tree, in three places that must agree: the circuit
(`circomlib`), the browser (`poseidon-lite`), and the contract
(`poseidon-solidity`). A test checks that they do.

**Merkle tree.** A binary tree of depth 10 over the commitments, so up to 1,024
voters. Its root is a single 32-byte value that commits to the whole roll. A
voter proves membership by supplying the ten sibling hashes on the path from
their leaf to the root. Inside a zero-knowledge proof, that path stays hidden.

**Nullifier.** `N = Poseidon(s, electionId)`. It is deterministic, so the same
voter always produces the same `N` in a given election and a second ballot is
detectable. It is one-way, so `N` does not reveal `s`, and without `s` nobody
can tell which commitment `C = Poseidon(s)` it belongs to. Including the
election ID means the same key has unrelated nullifiers in different elections.

**Groth16.** A zk-SNARK with constant-size proofs (two points in G1 and one in
G2, 256 bytes as calldata) and verification by a fixed number of pairings,
which the EVM supports through precompiled contracts. The cost is a trusted
setup specific to the circuit.

## The circuit

[`circuits/vote.circom`](../circuits/vote.circom) and
[`circuits/merkle.circom`](../circuits/merkle.circom), 2,884 constraints.

| Signal | Visibility | Role |
| --- | --- | --- |
| `secret` | private | The voting key. |
| `pathElements[10]` | private | Sibling hashes from the leaf to the root. |
| `pathIndices[10]` | private | Left or right at each level; together, the leaf's position. |
| `root` | public output | Merkle root computed from the above. |
| `nullifierHash` | public output | `Poseidon(secret, electionId)`. |
| `electionId` | public input | Which election this ballot is for. |
| `vote` | public input | Candidate index. |

The statement proved is:

> I know a `secret` and a Merkle path such that `Poseidon(secret)` is a leaf of
> the tree with this `root`, and `nullifierHash = Poseidon(secret, electionId)`.

Points worth noting in the implementation:

- **`root` and `nullifierHash` are outputs.** The circuit computes them; the
  prover cannot choose them. The contract then compares `root` with the one it
  stores, which is what makes the proof mean "registered here" rather than "in
  some tree I made up".
- **Path indices are constrained to bits** (`x * (1 - x) === 0`). Signals are
  field elements; without the check a prover could supply a non-boolean index
  and mix a node with its sibling.
- **`vote` is squared into an unused signal.** The vote takes no part in the
  statement, but it must still be bound to the proof so it cannot be changed
  afterwards. snarkjs already adds a constraint for every public signal during
  setup; the explicit square means the circuit does not depend on that.
- **`vote` is not range-checked in the circuit.** The contract checks it
  against the number of candidates, which is cheaper and keeps the circuit
  independent of any one election.

The public signals are ordered `[root, nullifierHash, electionId, vote]`, and
the contract builds that array itself from its own storage plus the two caller
arguments.

## The contract

[`contracts/Election.sol`](../contracts/Election.sol). One deployment per
election, with two helpers: `Groth16Verifier` (generated by snarkjs from the
proving key) and `PoseidonT3` (the hasher).

**Phases.** `Registration → Voting → Ended`, forward only, moved by the owner.
Registration and voting never overlap, which is what lets the contract keep a
single Merkle root instead of a history of them.

**Registration.** `register(commitment)` requires the sender to be on the
eligibility list and not already registered, and the commitment to be a
non-zero field element that is not already in the tree. Two equal leaves would
share a nullifier, so the second voter could never vote.

**Incremental Merkle tree.** Recomputing a 1,024-leaf tree on every
registration would be far too expensive. The contract instead stores, per
level, the most recent left-hand node (`filledSubtrees`) and the hash of an
empty subtree (`zeroHashes`). Appending a leaf then takes exactly ten hashes:
at each level the new node is either a left child paired with an empty
subtree, or a right child paired with the stored left sibling.

**Voting.** `castVote(vote, nullifierHash, a, b, c)`:

```solidity
require(phase == Phase.Voting, "Voting is not open");
require(vote < candidates.length, "Invalid candidate");
require(!nullifierUsed[nullifierHash], "Already voted");
require(
    verifier.verifyProof(a, b, c, [merkleRoot, nullifierHash, electionId, vote]),
    "Invalid proof"
);
nullifierUsed[nullifierHash] = true;
voteCounts[vote]++;
```

`msg.sender` is not read. The root and election ID come from storage, never
from the caller. The generated verifier rejects public signals at or above the
field modulus; without that, `nullifierHash + p` would verify as the same
field element while being a different `uint256` key in `nullifierUsed`, which
would allow a second vote. A test covers this case.

**Election ID.** `keccak256(chainId, address(this)) >> 8`, set in the
constructor. The shift makes it fit in the 254-bit field.

## The browser

Plain JavaScript in [`app/static/js`](../app/static/js), with snarkjs, ethers
and a Poseidon bundle vendored as static files.

- **Voting key** ([`zk.js`](../app/static/js/zk.js)). 31 bytes from
  `crypto.getRandomValues`, which is always below the field modulus, so there
  is no modular reduction and no bias. It is stored in `localStorage` per
  election and can be exported as a file.
- **Registration** ([`ballot.js`](../app/static/js/ballot.js)). The page calls
  `register` through the connected wallet: MetaMask, or one of the local
  node's unlocked test accounts when running against a development chain.
- **Proving.** The page fetches every commitment, rebuilds the tree, and
  refuses to continue unless its root equals the contract's. It then runs
  `snarkjs.groth16.fullProve` with the compiled circuit (`vote.wasm`) and
  proving key (`vote_final.zkey`), and verifies the result locally against
  the verification key before sending anything.
- **What is sent.** Only the candidate index, the nullifier and the proof go
  to the relayer. The secret and the Merkle path are never transmitted.

The page fetches the whole roll rather than asking for one voter's path,
because that request would itself reveal which leaf belongs to the asker.

## The server

A Flask app ([`app/`](../app)) with web3.py. It has two jobs, both using one
operator key from `.env`:

- **Election office.** Deploys the three contracts from
  `app/contract_artifacts.json`, adds eligible voters, and changes phase.
- **Relayer.** `POST /api/relay` takes `{vote, nullifierHash, proof}` and
  submits `castVote`, paying the gas. Gas estimation runs first, so a ballot
  the contract would reject is returned to the browser with the revert reason
  instead of being mined.

SQLite holds only bookkeeping: the address of the current election and a copy
of final tallies. Nothing in it is authoritative.

| Route | Purpose |
| --- | --- |
| `GET /api/election` | Phase, candidates, tally, root, election ID. |
| `GET /api/election/commitments` | The leaves of the voter roll. |
| `GET /api/election/voters/<address>` | Whether an address is eligible and registered. |
| `GET /api/election/record` | Registrations and ballots from the event log. |
| `POST /api/relay` | Submit a ballot. |
| `POST /api/admin/election`, `/voters`, `/start`, `/end` | Election office actions. |

## Trusted setup

Groth16 needs a structured reference string generated with secret randomness.
Anyone who keeps that randomness can forge proofs for the circuit, which here
would mean stuffing the ballot box.

[`scripts/build-circuit.sh`](../scripts/build-circuit.sh) runs both phases
(powers of tau, then the circuit-specific phase) locally with a single
contributor. That is acceptable for a demonstration and for nothing else. A
real deployment would use a public multi-party powers-of-tau and a phase-two
ceremony with independent contributors, where one honest participant is
enough, or switch to a proof system with a universal or transparent setup.

Each run of the script produces a new key pair, so the proving key, the
verification key, `Groth16Verifier.sol` and `contract_artifacts.json` are only
valid as a set. `npm run build` regenerates all of them together.

## Costs

Measured on the local Hardhat chain and an Apple Silicon laptop.

| | |
| --- | --- |
| Circuit size | 2,884 constraints (fits a 2^12 powers-of-tau) |
| Proving key / circuit wasm | 1.7 MB / 2.0 MB, downloaded once by the browser |
| Proof generation, in browser | about 0.2 s |
| Proof size | 256 bytes of calldata |
| `register` gas | about 490k (685k for the first leaf) |
| `castVote` gas | 284k to 318k |
| Deployment gas | hasher 3.69M, verifier 0.41M, election 1.95M |

Registration is the expensive step because it runs ten Poseidon hashes in the
EVM. Verification is dominated by the pairing precompile.

## Who can do what

| Party | Can | Cannot |
| --- | --- | --- |
| Voter | Cast one ballot; prove to others how they voted by revealing their key. | Vote twice; vote in an election they did not register for. |
| Anyone watching the chain | See who registered, every choice, and the running tally; recompute the root. | Link a ballot to a registered address. |
| Relayer | See a ballot before it is mined and the network address it came from; refuse to forward it. | Change the choice, forge a ballot, or learn the voter's key or leaf. |
| Election owner | Decide who is eligible, including addresses it controls; open and close voting. | Alter a ballot or learn who cast it; add voters once voting has opened; reopen a closed election. |
| Whoever ran the setup | Forge proofs, if they kept the randomness. | Deanonymise honest voters. Knowing the setup randomness breaks soundness, not zero-knowledge. |

If the relayer refuses a ballot, the voter can submit the same proof from any
account that is not their registered one, since `castVote` accepts any sender.

## Limitations

- **Choices and the running tally are public.** This is anonymous voting, not
  secret-ballot voting. Hiding the count until the close needs encrypted
  ballots with threshold decryption, or a commit and reveal round.
- **No coercion resistance.** A voter can show someone their key, from which
  the nullifier and so the ballot follow. Designs such as MACI address this.
- **Small rolls leak.** Anonymity is only among registered voters. A unanimous
  result reveals everyone's vote; one registered voter has no anonymity.
- **Single-party trusted setup**, as described above.
- **The owner controls eligibility** and could register addresses of their own.
  The roll is public, so this is detectable, not preventable.
- **Network metadata.** The relayer sees IP addresses and timing. A voter who
  cares would reach it over Tor or submit from a fresh account.
- **Demo-grade key handling.** Voting keys are unencrypted in `localStorage`.
  The server's admin routes have no authentication and hold the operator key,
  so the server is for localhost only.
- **Fixed capacity.** Depth 10 allows 1,024 voters. A deeper tree costs about
  240 more constraints and one more on-chain hash per level.

## Tests

`npm test` runs 24 tests in Hardhat's in-process chain with real proofs.

- **Circuit** ([`test/circuit.test.js`](../test/circuit.test.js)): public
  signal order; a non-boolean path index is rejected; the same key yields
  unrelated nullifiers in different elections; the browser's Poseidon bundle
  matches the circuit.
- **Contract** ([`test/election.test.js`](../test/election.test.js)): on-chain
  root equals an off-chain tree from empty through nine insertions;
  registration rules (eligibility, one per address, duplicate or out-of-field
  commitments, closed after start); owner-only and forward-only phases; ballots
  relayed by a non-voter are tallied; and rejection of a second vote, a used
  nullifier shifted by the field modulus, an altered vote or nullifier, an
  unregistered secret, a proof for another deployment with the same voters,
  and an out-of-range candidate.

Not covered by automated tests: the full-tree case (1,024 registrations) and
the browser flow, which was exercised by hand against a local chain.
