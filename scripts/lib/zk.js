// Client side of the protocol: what a voter's device does with their secret.
const crypto = require("node:crypto");
const path = require("node:path");
const snarkjs = require("snarkjs");
const { poseidon1, poseidon2 } = require("poseidon-lite");

const TREE_DEPTH = 10;
const FIELD_MODULUS =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

const ZK_DIR = path.join(__dirname, "../../app/static/zk");
const WASM = path.join(ZK_DIR, "vote.wasm");
const ZKEY = path.join(ZK_DIR, "vote_final.zkey");

// 31 random bytes always fit in the 254-bit field, with no modular bias.
function randomSecret() {
  return BigInt("0x" + crypto.randomBytes(31).toString("hex"));
}

function createIdentity(secret = randomSecret()) {
  return { secret, commitment: poseidon1([secret]) };
}

// Rebuilds the contract's tree from its leaves. Returns every level, from the
// leaves up to the root, storing only the nodes that have a registered leaf
// beneath them.
function buildTree(leaves) {
  const levels = [leaves];
  let zero = 0n;
  const zeros = [];
  for (let depth = 0; depth < TREE_DEPTH; depth++) {
    zeros.push(zero);
    const below = levels[depth];
    const above = [];
    for (let i = 0; i < below.length; i += 2) {
      above.push(poseidon2([below[i], below[i + 1] ?? zero]));
    }
    levels.push(above);
    zero = poseidon2([zero, zero]);
  }
  return { levels, zeros, root: levels[TREE_DEPTH][0] ?? zero };
}

function merklePath(tree, leafIndex) {
  const pathElements = [];
  const pathIndices = [];
  let index = leafIndex;
  for (let depth = 0; depth < TREE_DEPTH; depth++) {
    const isRight = index % 2;
    const sibling = isRight ? index - 1 : index + 1;
    pathElements.push(tree.levels[depth][sibling] ?? tree.zeros[depth]);
    pathIndices.push(isRight);
    index = Math.floor(index / 2);
  }
  return { pathElements, pathIndices };
}

// Produces the arguments for Election.castVote, plus the raw snarkjs output.
async function proveVote({ secret, leaves, leafIndex, electionId, vote }) {
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(
    { secret, ...merklePath(buildTree(leaves), leafIndex), electionId, vote },
    WASM,
    ZKEY
  );
  return {
    proof,
    publicSignals,
    args: [vote, publicSignals[1], ...proofToCalldata(proof)],
  };
}

// snarkjs gives projective points, so the trailing 1 is dropped. The G2 point
// also needs each coordinate pair swapped: snarkjs writes an element x0 + x1*u
// as [x0, x1], while the EVM pairing precompile expects [x1, x0].
function proofToCalldata({ pi_a, pi_b, pi_c }) {
  return [
    [pi_a[0], pi_a[1]],
    [
      [pi_b[0][1], pi_b[0][0]],
      [pi_b[1][1], pi_b[1][0]],
    ],
    [pi_c[0], pi_c[1]],
  ];
}

module.exports = {
  FIELD_MODULUS,
  TREE_DEPTH,
  ZK_DIR,
  buildTree,
  createIdentity,
  merklePath,
  proveVote,
};
