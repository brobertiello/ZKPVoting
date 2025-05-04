// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

import "@openzeppelin/contracts/access/Ownable.sol";

interface IVerifier {
    function verifyProof(
        uint256[2] memory a,
        uint256[2][2] memory b,
        uint256[2] memory c,
        uint256[2] memory input
    ) external view returns (bool);
}

contract VoteVerifier is Ownable {
    IVerifier public verifier;
    mapping(uint256 => bool) public nullifiers;
    uint256 public totalVotes;
    uint256 public yesVotes;
    uint256 public noVotes;
    
    event VoteCast(uint256 nullifier, uint256 commitment);
    
    constructor(address _verifier) {
        verifier = IVerifier(_verifier);
    }
    
    function castVote(
        uint256[2] memory a,
        uint256[2][2] memory b,
        uint256[2] memory c,
        uint256[2] memory input
    ) external {
        // input[0] is the nullifier
        // input[1] is the commitment
        
        require(!nullifiers[input[0]], "Vote already cast");
        require(verifier.verifyProof(a, b, c, input), "Invalid proof");
        
        nullifiers[input[0]] = true;
        totalVotes++;
        
        // The commitment's least significant bit determines the vote
        if (input[1] & 1 == 1) {
            yesVotes++;
        } else {
            noVotes++;
        }
        
        emit VoteCast(input[0], input[1]);
    }
    
    function getResults() external view returns (uint256, uint256, uint256) {
        return (totalVotes, yesVotes, noVotes);
    }
} 