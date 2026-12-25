const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-network-helpers");
const { poseidon2 } = require("poseidon-lite");
const { FIELD_MODULUS, buildTree, createIdentity, proveVote } = require("../scripts/lib/zk");
const { deployElection } = require("../scripts/lib/deploy");

const CANDIDATES = ["Ada Lovelace", "Alan Turing", "Grace Hopper"];
const Phase = { Registration: 0n, Voting: 1n, Ended: 2n };

describe("Election", function () {
  async function deployed() {
    const [owner, relayer, outsider, ...voters] = await ethers.getSigners();
    const { election, hasher } = await deployElection("Student council", CANDIDATES);
    await election.addVoters(voters);
    return { election, hasher, owner, relayer, outsider, voters };
  }

  // Four registered voters, with registration still open.
  async function registered() {
    const context = await deployed();
    const identities = [101n, 102n, 103n, 104n].map((secret) => createIdentity(secret));
    for (const [i, { commitment }] of identities.entries()) {
      await context.election.connect(context.voters[i]).register(commitment);
    }
    return { ...context, identities };
  }

  async function votingOpen() {
    const context = await registered();
    await context.election.startVoting();
    return context;
  }

  async function proofFor(election, secret, leafIndex, vote) {
    return proveVote({
      secret,
      leaves: [...(await election.getCommitments())],
      leafIndex,
      electionId: await election.electionId(),
      vote,
    });
  }

  describe("deployment", function () {
    it("initialises the election", async function () {
      const { election, owner } = await loadFixture(deployed);
      const { chainId } = await ethers.provider.getNetwork();
      const digest = ethers.solidityPackedKeccak256(
        ["uint256", "address"],
        [chainId, await election.getAddress()]
      );

      expect(await election.owner()).to.equal(owner.address);
      expect(await election.title()).to.equal("Student council");
      expect(await election.phase()).to.equal(Phase.Registration);
      expect(await election.electionId()).to.equal(BigInt(digest) >> 8n);

      const { names, votes } = await election.getCandidates();
      expect(names).to.deep.equal(CANDIDATES);
      expect(votes).to.deep.equal([0n, 0n, 0n]);
    });

    it("requires at least two candidates", async function () {
      await expect(deployElection("Uncontested", ["Only one"])).to.be.revertedWith(
        "At least two candidates required"
      );
    });
  });

  describe("Merkle tree", function () {
    it("hashes with the same Poseidon on-chain and off-chain", async function () {
      const { hasher } = await loadFixture(deployed);
      const contract = await ethers.getContractAt(
        "IPoseidonHasher",
        await hasher.getAddress()
      );
      for (const pair of [[0n, 0n], [1n, 2n], [FIELD_MODULUS - 1n, 5n]]) {
        expect(await contract.hash(pair)).to.equal(poseidon2(pair));
      }
    });

    it("matches a tree built off-chain, from empty through nine insertions", async function () {
      const { election, voters } = await loadFixture(deployed);
      const leaves = [];
      expect(await election.merkleRoot()).to.equal(buildTree(leaves).root);

      for (let i = 0; i < 9; i++) {
        const { commitment } = createIdentity();
        await election.connect(voters[i]).register(commitment);
        leaves.push(commitment);
        expect(await election.merkleRoot()).to.equal(buildTree(leaves).root);
      }
      expect(await election.getCommitments()).to.deep.equal(leaves);
      expect(await election.registeredCount()).to.equal(9n);
    });
  });

  describe("registration", function () {
    it("records the commitment and its leaf index", async function () {
      const { election, voters } = await loadFixture(deployed);
      await expect(election.connect(voters[0]).register(5n))
        .to.emit(election, "VoterRegistered")
        .withArgs(voters[0].address, 5n, 0n);
      expect(await election.hasRegistered(voters[0].address)).to.equal(true);
    });

    it("rejects an address that is not on the voter list", async function () {
      const { election, outsider } = await loadFixture(deployed);
      await expect(election.connect(outsider).register(5n)).to.be.revertedWith(
        "Address is not on the voter list"
      );
    });

    it("rejects a second registration from the same address", async function () {
      const { election, voters } = await loadFixture(registered);
      await expect(election.connect(voters[0]).register(5n)).to.be.revertedWith(
        "Address already registered"
      );
    });

    it("rejects a commitment that is already in the tree", async function () {
      const { election, voters, identities } = await loadFixture(registered);
      await expect(
        election.connect(voters[4]).register(identities[0].commitment)
      ).to.be.revertedWith("Commitment already registered");
    });

    it("rejects commitments outside the field, and zero", async function () {
      const { election, voters } = await loadFixture(deployed);
      for (const invalid of [0n, FIELD_MODULUS]) {
        await expect(election.connect(voters[0]).register(invalid)).to.be.revertedWith(
          "Invalid identity commitment"
        );
      }
    });

    it("closes when voting starts", async function () {
      const { election, voters } = await loadFixture(votingOpen);
      await expect(election.connect(voters[4]).register(5n)).to.be.revertedWith(
        "Registration is closed"
      );
      await expect(election.addVoters([voters[5]])).to.be.revertedWith(
        "Registration is closed"
      );
    });
  });

  describe("phases", function () {
    it("lets only the owner manage the election", async function () {
      const { election, outsider } = await loadFixture(registered);
      const asOutsider = election.connect(outsider);
      const denied = "Only the owner can do this";
      await expect(asOutsider.addVoters([outsider])).to.be.revertedWith(denied);
      await expect(asOutsider.startVoting()).to.be.revertedWith(denied);
      await election.startVoting();
      await expect(asOutsider.endVoting()).to.be.revertedWith(denied);
    });

    it("moves only forwards, and needs a registered voter to start", async function () {
      const { election, voters } = await loadFixture(deployed);
      await expect(election.startVoting()).to.be.revertedWith("No voters have registered");
      await expect(election.endVoting()).to.be.revertedWith("Voting is not open");

      await election.connect(voters[0]).register(5n);
      await expect(election.startVoting())
        .to.emit(election, "VotingStarted")
        .withArgs(await election.merkleRoot(), 1n);
      await expect(election.startVoting()).to.be.revertedWith("Voting has already started");

      await expect(election.endVoting()).to.emit(election, "VotingEnded");
      expect(await election.phase()).to.equal(Phase.Ended);
      await expect(election.endVoting()).to.be.revertedWith("Voting is not open");
    });

    it("accepts votes only while voting is open", async function () {
      const { election, identities } = await loadFixture(registered);
      const { args } = await proofFor(election, identities[0].secret, 0, 1);

      await expect(election.castVote(...args)).to.be.revertedWith("Voting is not open");
      await election.startVoting();
      await election.endVoting();
      await expect(election.castVote(...args)).to.be.revertedWith("Voting is not open");
    });
  });

  describe("voting", function () {
    it("tallies votes sent by a relayer that is not a voter", async function () {
      const { election, relayer, identities } = await loadFixture(votingOpen);
      const choices = [2, 0, 2, 1];

      for (const [i, vote] of choices.entries()) {
        const { args } = await proofFor(election, identities[i].secret, i, vote);
        await expect(election.connect(relayer).castVote(...args))
          .to.emit(election, "VoteCast")
          .withArgs(args[1], vote);
        expect(await election.nullifierUsed(args[1])).to.equal(true);
      }

      const { votes } = await election.getCandidates();
      expect(votes).to.deep.equal([1n, 1n, 2n]);
      expect(await election.totalVotes()).to.equal(4n);
    });

    it("rejects a second vote from the same identity, even for another candidate", async function () {
      const { election, identities } = await loadFixture(votingOpen);
      const first = await proofFor(election, identities[0].secret, 0, 1);
      const second = await proofFor(election, identities[0].secret, 0, 2);

      await election.castVote(...first.args);
      await expect(election.castVote(...first.args)).to.be.revertedWith("Already voted");
      await expect(election.castVote(...second.args)).to.be.revertedWith("Already voted");
    });

    it("rejects a used nullifier shifted by the field modulus", async function () {
      const { election, identities } = await loadFixture(votingOpen);
      const { args } = await proofFor(election, identities[0].secret, 0, 1);
      await election.castVote(...args);

      const [vote, nullifierHash, ...proof] = args;
      const alias = BigInt(nullifierHash) + FIELD_MODULUS;
      await expect(election.castVote(vote, alias, ...proof)).to.be.revertedWith(
        "Invalid proof"
      );
    });

    it("rejects a valid proof whose vote or nullifier was altered", async function () {
      const { election, identities } = await loadFixture(votingOpen);
      const { args } = await proofFor(election, identities[0].secret, 0, 1);
      const [vote, nullifierHash, ...proof] = args;

      await expect(election.castVote(2, nullifierHash, ...proof)).to.be.revertedWith(
        "Invalid proof"
      );
      await expect(
        election.castVote(vote, BigInt(nullifierHash) + 1n, ...proof)
      ).to.be.revertedWith("Invalid proof");
      await election.castVote(...args);
    });

    it("rejects a proof made with an unregistered secret", async function () {
      const { election } = await loadFixture(votingOpen);
      const { args } = await proofFor(election, 999n, 0, 1);
      await expect(election.castVote(...args)).to.be.revertedWith("Invalid proof");
    });

    it("rejects a proof made for another election with the same voters", async function () {
      const { election, voters, identities } = await loadFixture(votingOpen);
      const { election: other } = await deployElection("Runoff", CANDIDATES);
      await other.addVoters(voters);
      for (const [i, { commitment }] of identities.entries()) {
        await other.connect(voters[i]).register(commitment);
      }
      await other.startVoting();
      expect(await other.merkleRoot()).to.equal(await election.merkleRoot());

      const { args } = await proofFor(election, identities[0].secret, 0, 1);
      await expect(other.castVote(...args)).to.be.revertedWith("Invalid proof");
      await election.castVote(...args);
    });

    it("rejects a candidate that does not exist", async function () {
      const { election, identities } = await loadFixture(votingOpen);
      const { args } = await proofFor(election, identities[0].secret, 0, CANDIDATES.length);
      await expect(election.castVote(...args)).to.be.revertedWith("Invalid candidate");
    });
  });
});
