# ZK Ballot

Anonymous on-chain voting. A voter proves, in zero knowledge, that they are on
the voter roll and have not voted before, without revealing which voter they
are. The contract checks the proof and counts the ballot; no voter address is
ever attached to a choice.

![The ballot page during voting](docs/screenshots/ballot.png)

Built with Circom and snarkjs (Groth16), Solidity and Hardhat, and a Flask
server using web3.py. Originally a final project for a graduate course on
blockchains and cryptocurrencies; see [Project history](#project-history).

## The idea

Voting straight from a wallet is easy to build and publishes every voter's
choice next to their address. ZK Ballot separates the two:

1. **Register.** An eligible wallet publishes a commitment `C = Poseidon(s)` to
   a secret `s` generated in the browser. The contract adds `C` to a Merkle
   tree. This is the only time the voter's address appears.
2. **Vote.** The browser generates a Groth16 proof that it knows a secret
   behind *some* leaf of that tree, and publishes a nullifier
   `N = Poseidon(s, electionId)` with the chosen candidate. A relayer sends
   the transaction.
3. **Count.** The contract verifies the proof against its own Merkle root,
   rejects a nullifier it has seen, and increments a public tally.

The result is two public lists, who registered and what was cast, with nothing
that joins a row of one to a row of the other.

![The public record: voter roll and ballot box](docs/screenshots/public-record.png)

The full design, including the circuit, the contract, costs and a threat model,
is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## What is in the repository

```
circuits/     vote.circom, merkle.circom: the statement being proved
contracts/    Election.sol, plus the snarkjs-generated Groth16Verifier.sol
test/         Hardhat tests that generate real proofs
scripts/      circuit build, artifact export, and a command-line demo
app/          Flask server (election office and relayer) and the web interface
  static/zk/      compiled circuit and proving key, loaded by the browser
  static/vendor/  snarkjs, ethers and Poseidon as plain script files
docs/         architecture, the claims audit, screenshots
```

## Running it

Requires Node.js 20 or newer and Python 3.9 or newer.

```bash
npm install
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Start a local chain in one terminal:

```bash
npm run node
```

and the app in another:

```bash
flask --app app.main run --port 5001
```

Then open <http://localhost:5001>. (Port 5001 because macOS uses 5000 for
AirPlay.)

The compiled circuit, proving key and contract artifacts are committed, so
nothing needs building to run the app. `npm run build` regenerates them:
it recompiles the circuit, runs a fresh trusted setup, regenerates the
verifier, and recompiles the contracts. The first compile downloads the
Solidity compiler.

### Walking through an election

No wallet extension is needed on the local chain; the wallet menu offers the
node's test accounts.

1. **Admin**: enter a title and candidates, choose *Use the local test
   accounts* for the eligible voters, and deploy.
2. **Ballot**: connect a test account, create a voting key, and register its
   commitment. Repeat with a few more accounts.
3. **Admin**: close registration and open voting.
4. **Ballot**: fill in an oval and choose *Prove and cast ballot*. The page
   shows each step: rebuilding the Merkle tree, generating the proof, checking
   it locally, and handing it to the relayer.
5. **Public record**: see the roll and the ballot box side by side, and
   recompute the Merkle root in the browser to check it against the contract.

![Proof generation and the ballot receipt](docs/screenshots/receipt.png)

`npm run demo` runs the same flow from the command line, including a rejected
double vote.

## Tests

```bash
npm test
```

24 tests run against Hardhat's in-process chain using real proofs. They check
that honest ballots are tallied, and that the contract rejects a second vote
from the same key, a ballot whose choice was altered after proving, a proof
from someone not on the roll, and a proof made for a different election. The
list is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#tests).

## Numbers

| | |
| --- | --- |
| Circuit | 2,884 constraints |
| Voter capacity | 1,024 (Merkle tree of depth 10) |
| Proof generation in the browser | about 0.2 s |
| Proof size | 256 bytes |
| Gas to register | about 490k |
| Gas to cast a ballot | about 300k |

## Limitations

This is a demonstration of the technique, not an election system.

- Choices and the running tally are public. Only the link between a voter and
  their choice is hidden.
- A voter can prove how they voted by revealing their key, so there is no
  protection against vote buying or coercion.
- The trusted setup is run locally by one party, who could forge proofs.
- The election owner decides who is eligible.
- The relayer can see where a ballot came from on the network and can decline
  to forward it. It cannot change one.
- Voting keys are kept unencrypted in browser storage, and the admin page has
  no login. Run it on localhost.

Each of these is discussed in
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#limitations).

## Project history

The first version was submitted in May 2025. A later review found that it did
not do what its documentation said: the application that ran was ordinary
wallet-based voting, and the zero-knowledge circuit and verifier in the
repository were never invoked and would not have been sound if they had been.

In December 2026 the circuit, contracts, server and interface were rewritten
so that the project's claims hold, with tests to show it. The review and every
change that followed from it are recorded in [docs/AUDIT.md](docs/AUDIT.md).
The original submission remains in the git history, and its report is kept at
[docs/archive/FinalProjectReport-2025.pdf](docs/archive/FinalProjectReport-2025.pdf).
The [original demo video](https://www.youtube.com/watch?v=C0251_z7eds) shows
that first version, not the current one.
