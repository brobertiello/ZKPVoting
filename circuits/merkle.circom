pragma circom 2.1.0;

include "../node_modules/circomlib/circuits/poseidon.circom";

// Recomputes the root of a binary Poseidon Merkle tree from a leaf and its
// authentication path. pathIndices[i] is 0 when the node on the path at level i
// is a left child and 1 when it is a right child, so reading the array from
// index 0 upwards gives the bits of the leaf index, least significant first.
template MerkleRoot(depth) {
    signal input leaf;
    signal input pathElements[depth];
    signal input pathIndices[depth];
    signal output root;

    signal node[depth + 1];
    signal left[depth];
    signal right[depth];
    component hashers[depth];

    node[0] <== leaf;

    for (var i = 0; i < depth; i++) {
        // Signals are field elements, not bits. Without this check a prover
        // could choose a fractional index, making left and right arbitrary
        // blends of the node and its sibling instead of an ordering of them.
        pathIndices[i] * (1 - pathIndices[i]) === 0;

        // Select the ordering with one multiplication per side:
        // index 0 gives (node, sibling), index 1 gives (sibling, node).
        left[i] <== node[i] + pathIndices[i] * (pathElements[i] - node[i]);
        right[i] <== pathElements[i] + pathIndices[i] * (node[i] - pathElements[i]);

        hashers[i] = Poseidon(2);
        hashers[i].inputs[0] <== left[i];
        hashers[i].inputs[1] <== right[i];
        node[i + 1] <== hashers[i].out;
    }

    root <== node[depth];
}
