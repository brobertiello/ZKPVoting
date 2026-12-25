// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Groth16Verifier} from "./Groth16Verifier.sol";
import {IPoseidonHasher} from "./IPoseidonHasher.sol";

/// @title Anonymous election
/// @notice Voters register a commitment to a secret, then vote with a zero-knowledge
///         proof that they know the secret behind one of the registered commitments.
///         The tally and each choice are public. Which voter cast which vote is not.
/// @dev One contract is deployed per election. The proof statement is defined in
///      circuits/vote.circom.
contract Election {
    enum Phase {
        Registration,
        Voting,
        Ended
    }

    uint8 public constant TREE_DEPTH = 10;

    /// @dev Order of the BN254 scalar field, in which the circuit does its arithmetic.
    uint256 private constant FIELD_MODULUS =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    Groth16Verifier private immutable verifier;
    IPoseidonHasher private immutable hasher;

    address public owner;
    string public title;
    Phase public phase;
    uint256 public electionId;

    uint256 public merkleRoot;
    uint256 public totalVotes;

    mapping(address => bool) public eligible;
    mapping(address => bool) public hasRegistered;
    mapping(uint256 => bool) public nullifierUsed;

    string[] private candidates;
    uint256[] private voteCounts;

    uint256[] private commitments;
    mapping(uint256 => bool) private commitmentUsed;

    /// @dev zeroHashes[i] is the root of an empty subtree of height i.
    uint256[TREE_DEPTH] private zeroHashes;
    /// @dev filledSubtrees[i] is the most recent left-hand node at level i, which is
    ///      the only part of the existing tree that a later insertion can need.
    uint256[TREE_DEPTH] private filledSubtrees;

    event VotersAdded(address[] voters);
    event VoterRegistered(address indexed voter, uint256 identityCommitment, uint256 leafIndex);
    event VotingStarted(uint256 merkleRoot, uint256 registeredCount);
    event VoteCast(uint256 indexed nullifierHash, uint256 vote);
    event VotingEnded();

    modifier onlyOwner() {
        require(msg.sender == owner, "Only the owner can do this");
        _;
    }

    constructor(
        string memory title_,
        string[] memory candidateNames,
        address verifier_,
        address hasher_
    ) {
        require(candidateNames.length >= 2, "At least two candidates required");

        owner = msg.sender;
        title = title_;
        candidates = candidateNames;
        voteCounts = new uint256[](candidateNames.length);
        verifier = Groth16Verifier(verifier_);
        hasher = IPoseidonHasher(hasher_);

        // Proofs commit to this value, so one made for another chain or another
        // deployment fails here. Dropping 8 bits makes it fit in the scalar field.
        electionId = uint256(keccak256(abi.encodePacked(block.chainid, address(this)))) >> 8;

        uint256 node = 0;
        for (uint256 i = 0; i < TREE_DEPTH; i++) {
            zeroHashes[i] = node;
            node = IPoseidonHasher(hasher_).hash([node, node]);
        }
        merkleRoot = node;
    }

    // Registration

    function addVoters(address[] calldata voters) external onlyOwner {
        require(phase == Phase.Registration, "Registration is closed");
        for (uint256 i = 0; i < voters.length; i++) {
            eligible[voters[i]] = true;
        }
        emit VotersAdded(voters);
    }

    /// @param identityCommitment Poseidon(secret), computed on the voter's device.
    function register(uint256 identityCommitment) external {
        require(phase == Phase.Registration, "Registration is closed");
        require(eligible[msg.sender], "Address is not on the voter list");
        require(!hasRegistered[msg.sender], "Address already registered");
        require(
            identityCommitment != 0 && identityCommitment < FIELD_MODULUS,
            "Invalid identity commitment"
        );
        // Two equal leaves share a nullifier, so the second voter could never vote.
        require(!commitmentUsed[identityCommitment], "Commitment already registered");
        require(commitments.length < 2 ** TREE_DEPTH, "Voter tree is full");

        hasRegistered[msg.sender] = true;
        commitmentUsed[identityCommitment] = true;
        uint256 leafIndex = commitments.length;
        commitments.push(identityCommitment);
        merkleRoot = _insert(identityCommitment, leafIndex);

        emit VoterRegistered(msg.sender, identityCommitment, leafIndex);
    }

    // Phase changes

    /// @notice Closes registration, which fixes the Merkle root for the whole vote.
    function startVoting() external onlyOwner {
        require(phase == Phase.Registration, "Voting has already started");
        require(commitments.length > 0, "No voters have registered");
        phase = Phase.Voting;
        emit VotingStarted(merkleRoot, commitments.length);
    }

    function endVoting() external onlyOwner {
        require(phase == Phase.Voting, "Voting is not open");
        phase = Phase.Ended;
        emit VotingEnded();
    }

    // Voting

    /// @notice Counts a vote if its proof is valid.
    /// @dev Deliberately ignores msg.sender: a relayer submits the transaction so
    ///      that the voter's address is never connected to the vote.
    function castVote(
        uint256 vote,
        uint256 nullifierHash,
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c
    ) external {
        require(phase == Phase.Voting, "Voting is not open");
        require(vote < candidates.length, "Invalid candidate");
        require(!nullifierUsed[nullifierHash], "Already voted");

        // The root and election id come from storage, never from the caller. The
        // verifier also rejects signals >= the field modulus, without which
        // nullifierHash + FIELD_MODULUS would pass as a second, unused nullifier.
        require(
            verifier.verifyProof(a, b, c, [merkleRoot, nullifierHash, electionId, vote]),
            "Invalid proof"
        );

        nullifierUsed[nullifierHash] = true;
        voteCounts[vote]++;
        totalVotes++;
        emit VoteCast(nullifierHash, vote);
    }

    // Views

    function getCandidates()
        external
        view
        returns (string[] memory names, uint256[] memory votes)
    {
        return (candidates, voteCounts);
    }

    /// @notice All leaves in insertion order, from which a voter rebuilds the tree
    ///         locally to find their Merkle path.
    function getCommitments() external view returns (uint256[] memory) {
        return commitments;
    }

    function registeredCount() external view returns (uint256) {
        return commitments.length;
    }

    /// @dev Appends a leaf and returns the new root, using one hash per level. A left
    ///      child has nothing to its right yet, so it is paired with an empty subtree
    ///      and remembered. A right child is paired with the remembered left sibling.
    function _insert(uint256 leaf, uint256 index) private returns (uint256 node) {
        node = leaf;
        for (uint256 i = 0; i < TREE_DEPTH; i++) {
            if (index % 2 == 0) {
                filledSubtrees[i] = node;
                node = hasher.hash([node, zeroHashes[i]]);
            } else {
                node = hasher.hash([filledSubtrees[i], node]);
            }
            index /= 2;
        }
    }
}
