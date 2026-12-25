pragma circom 2.1.0;

include "../node_modules/circomlib/circuits/poseidon.circom";
include "./merkle.circom";

// Statement proved:
//   "I know a secret whose commitment Poseidon(secret) is a leaf of the tree
//    with this root, and nullifierHash = Poseidon(secret, electionId)."
//
// The root and nullifier are outputs, so the circuit computes them and the
// verifier learns nothing else about the secret or the leaf's position.
// Public signal order (outputs first, then public inputs):
//   [root, nullifierHash, electionId, vote]
template Vote(depth) {
    signal input secret;
    signal input pathElements[depth];
    signal input pathIndices[depth];

    signal input electionId;
    signal input vote;

    signal output root;
    signal output nullifierHash;

    // Membership. The contract compares the resulting root with its own, so a
    // proof is only useful if this leaf was really registered.
    component commitment = Poseidon(1);
    commitment.inputs[0] <== secret;

    component tree = MerkleRoot(depth);
    tree.leaf <== commitment.out;
    for (var i = 0; i < depth; i++) {
        tree.pathElements[i] <== pathElements[i];
        tree.pathIndices[i] <== pathIndices[i];
    }
    root <== tree.root;

    // One vote per identity. The nullifier is a deterministic function of the
    // secret, so voting twice repeats it, but it cannot be linked back to the
    // commitment without knowing the secret. Hashing in electionId gives the
    // same identity an unrelated nullifier in every election.
    component nullifier = Poseidon(2);
    nullifier.inputs[0] <== secret;
    nullifier.inputs[1] <== electionId;
    nullifierHash <== nullifier.out;

    // The choice plays no part in the statement above, but it must still be
    // bound to the proof. In plain Groth16, a public input that appears in no
    // constraint has no effect on verification, so a relayer could swap the
    // candidate and the proof would still pass. snarkjs guards against this by
    // adding a constraint per public signal during setup, but the circuit should
    // be sound without relying on that. Squaring is a cheap constraint that the
    // optimizer cannot remove.
    signal voteSquare;
    voteSquare <== vote * vote;
}

component main {public [electionId, vote]} = Vote(10);
