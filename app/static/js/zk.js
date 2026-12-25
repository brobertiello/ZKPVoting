"use strict";

/*
 * Client-side cryptography: voting keys, the Merkle tree of the voter roll,
 * and Groth16 proof generation. Everything secret stays in this file's caller;
 * nothing here talks to the network except to fetch the circuit artifacts.
 *
 * Depends on globals from static/vendor: poseidon1, poseidon2 (poseidon-lite)
 * and snarkjs.
 */

const ZK = (() => {
  const ARTIFACTS = {
    wasm: "/static/zk/vote.wasm",
    zkey: "/static/zk/vote_final.zkey",
    vkey: "/static/zk/verification_key.json",
  };

  /* A uniformly random 248-bit value. 2^248 is below the BN254 scalar field
     modulus, so no reduction (and no modulo bias) is needed. */
  function randomSecret() {
    const bytes = crypto.getRandomValues(new Uint8Array(31));
    return BigInt("0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""));
  }

  /* What goes on the voter roll: a one-way hash of the secret. */
  const commitmentOf = (secret) => poseidon1([secret]);

  /* What is published with a ballot. Deterministic per (key, election), so a
     second ballot from the same key is recognisable, but without the secret it
     cannot be matched to a commitment on the roll. */
  const nullifierOf = (secret, electionId) => poseidon2([secret, electionId]);

  /* Rebuild the contract's Merkle tree from its leaves. Missing nodes are the
     hash of an empty subtree of that height, exactly as the contract does. */
  function buildTree(leaves, depth) {
    const zeros = [0n];
    for (let level = 1; level <= depth; level++) {
      zeros.push(poseidon2([zeros[level - 1], zeros[level - 1]]));
    }
    const layers = [leaves];
    for (let level = 0; level < depth; level++) {
      const below = layers[level];
      const above = [];
      for (let i = 0; i < below.length; i += 2) {
        above.push(poseidon2([below[i], below[i + 1] ?? zeros[level]]));
      }
      layers.push(above);
    }
    return { depth, layers, zeros, root: layers[depth][0] ?? zeros[depth] };
  }

  /* Sibling hashes from a leaf up to the root, and whether the node on the
     path is a left (0) or right (1) child at each level. */
  function merklePath(tree, leafIndex) {
    const pathElements = [];
    const pathIndices = [];
    let index = leafIndex;
    for (let level = 0; level < tree.depth; level++) {
      pathElements.push(tree.layers[level][index ^ 1] ?? tree.zeros[level]);
      pathIndices.push(index & 1);
      index >>= 1;
    }
    return { pathElements, pathIndices };
  }

  /* Generate the proof for one ballot.
     Private inputs: secret, Merkle path. Public: electionId, vote.
     Public outputs computed by the circuit: root, nullifierHash. */
  async function prove({ secret, electionId, vote, tree, leafIndex }) {
    const { pathElements, pathIndices } = merklePath(tree, leafIndex);
    const input = {
      secret: secret.toString(),
      pathElements: pathElements.map(String),
      pathIndices: pathIndices.map(String),
      electionId: electionId.toString(),
      vote: vote.toString(),
    };
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      input, ARTIFACTS.wasm, ARTIFACTS.zkey,
    );
    const [root, nullifierHash] = publicSignals;
    return { proof, publicSignals, root, nullifierHash };
  }

  /* Check a proof against the verification key, the same check the contract runs. */
  async function verify(proof, publicSignals) {
    const vkey = await (await fetch(ARTIFACTS.vkey)).json();
    return snarkjs.groth16.verify(vkey, publicSignals, proof);
  }

  /* snarkjs proof -> the a, b, c arguments of the Solidity verifier. The G2
     point's coordinate pairs are swapped: the EVM pairing precompile expects
     the imaginary part first. */
  function toCalldata(proof) {
    return {
      a: [proof.pi_a[0], proof.pi_a[1]],
      b: [
        [proof.pi_b[0][1], proof.pi_b[0][0]],
        [proof.pi_b[1][1], proof.pi_b[1][0]],
      ],
      c: [proof.pi_c[0], proof.pi_c[1]],
    };
  }

  return { randomSecret, commitmentOf, nullifierOf, buildTree, merklePath, prove, verify, toCalldata };
})();

/*
 * Voting keys held by this browser, per election.
 *
 * Stored unencrypted in localStorage: fine for a demo, not for a real election,
 * where the key belongs in a wallet or OS keystore.
 */
const Keys = (() => {
  const storageKey = (election) => `zkballot:keys:${App.chainId}:${election.address.toLowerCase()}`;

  function list(election) {
    try {
      return JSON.parse(localStorage.getItem(storageKey(election))) || [];
    } catch {
      return [];
    }
  }

  function save(election, keys) {
    localStorage.setItem(storageKey(election), JSON.stringify(keys));
  }

  function forWallet(election, wallet) {
    return list(election).find((key) => key.wallet?.toLowerCase() === wallet.toLowerCase());
  }

  function create(election, wallet) {
    const secret = ZK.randomSecret();
    const key = {
      secret: secret.toString(),
      commitment: ZK.commitmentOf(secret).toString(),
      wallet,
      receipt: null,
    };
    save(election, [...list(election), key]);
    return key;
  }

  function update(election, commitment, changes) {
    save(election, list(election).map((key) =>
      key.commitment === commitment ? { ...key, ...changes } : key));
  }

  /*
   * Accept a key file exported from another browser. The commitment is
   * recomputed from the secret rather than trusted from the file. The imported
   * key goes first, so it is the one used for its wallet from now on.
   */
  function importFile(election, text) {
    let parsed, secret;
    try {
      parsed = JSON.parse(text);
      secret = BigInt(parsed.secret);
    } catch {
      throw new Error("That file is not a voting key.");
    }
    if (parsed.election && parsed.election.toLowerCase() !== election.address.toLowerCase()) {
      throw new Error(`This key file is for a different election (${UI.short(parsed.election)}).`);
    }
    const commitment = ZK.commitmentOf(secret).toString();
    const existing = list(election).find((key) => key.commitment === commitment);
    const key = existing ||
      { secret: secret.toString(), commitment, wallet: parsed.wallet || null, receipt: null };
    save(election, [key, ...list(election).filter((other) => other.commitment !== commitment)]);
    return { key, added: !existing };
  }

  function download(election, key) {
    const file = {
      note: "ZK Ballot voting key. Anyone holding this file can cast this voter's ballot.",
      election: election.address,
      wallet: key.wallet,
      secret: key.secret,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `voting-key-${election.address.slice(2, 8)}-${UI.hex(key.commitment).slice(2, 8)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return { list, forWallet, create, update, importFile, download };
})();
