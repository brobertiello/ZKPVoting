// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

import "./Verifier.sol";

contract Voting {
    struct Candidate {
        string name;
        uint256 voteCount;
    }
    
    Candidate[] public candidates;
    mapping(bytes32 => bool) public nullifierHashes; // Track used nullifiers
    bool public isActive;
    Verifier public verifier;
    
    event Voted(uint256 candidateIndex, bytes32 nullifierHash);
    event VotingEnded();
    
    constructor(address _verifier) {
        isActive = true;
        verifier = Verifier(_verifier);
    }
    
    function addCandidate(string memory _name) public {
        require(isActive, "Voting has ended");
        candidates.push(Candidate({
            name: _name,
            voteCount: 0
        }));
    }
    
    function vote(
        uint256[2] memory a,
        uint256[2][2] memory b,
        uint256[2] memory c,
        uint256[1] memory input,
        bytes32 nullifierHash
    ) public {
        require(isActive, "Voting has ended");
        require(!nullifierHashes[nullifierHash], "Nullifier already used");
        
        // Verify the proof
        require(
            verifier.verifyProof(a, b, c, input),
            "Invalid proof"
        );
        
        // Get the candidate index from the public input
        uint256 candidateIndex = input[0];
        require(candidateIndex < candidates.length, "Invalid candidate index");
        
        // Record the vote
        candidates[candidateIndex].voteCount++;
        nullifierHashes[nullifierHash] = true;
        
        emit Voted(candidateIndex, nullifierHash);
    }
    
    function endVoting() public {
        require(isActive, "Voting has already ended");
        isActive = false;
        emit VotingEnded();
    }
    
    function getCandidateCount() public view returns (uint256) {
        return candidates.length;
    }
    
    function getCandidate(uint256 _index) public view returns (string memory name, uint256 voteCount) {
        require(_index < candidates.length, "Invalid candidate index");
        Candidate memory candidate = candidates[_index];
        return (candidate.name, candidate.voteCount);
    }
    
    function getVotingStatus() public view returns (bool) {
        return isActive;
    }
} 