pragma circom 2.0.0;

include "circomlib/circuits/comparators.circom";
include "circomlib/circuits/poseidon.circom";

template VoteVerification() {
    // Private inputs
    signal private input voterSecret;  // Voter's secret key
    signal private input vote;         // The actual vote (0 or 1)
    
    // Public inputs
    signal input nullifier;           // Public nullifier to prevent double voting
    signal input commitment;          // Public commitment to the vote
    
    // Intermediate signals
    signal intermediate[2];
    
    // Hash the voter's secret key
    component poseidon = Poseidon(1);
    poseidon.inputs[0] <== voterSecret;
    intermediate[0] <== poseidon.out;
    
    // Hash the vote
    component voteHash = Poseidon(1);
    voteHash.inputs[0] <== vote;
    intermediate[1] <== voteHash.out;
    
    // Combine hashes to create commitment
    component finalHash = Poseidon(2);
    finalHash.inputs[0] <== intermediate[0];
    finalHash.inputs[1] <== intermediate[1];
    
    // Verify the commitment matches
    finalHash.out === commitment;
    
    // Verify vote is binary (0 or 1)
    component isBinary = LessThan(32);
    isBinary.in[0] <== vote;
    isBinary.in[1] <== 2;
    isBinary.out === 1;
}

component main = VoteVerification(); 