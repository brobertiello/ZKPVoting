// Walks through one election from deployment to tally.
//
//   npm run demo                          in-process chain
//   npm run demo -- --network localhost   chain started with `npm run node`
const { ethers } = require("hardhat");
const { createIdentity, proveVote } = require("./lib/zk");
const { deployElection } = require("./lib/deploy");

const CANDIDATES = ["Ada Lovelace", "Alan Turing"];

async function gasUsed(transaction) {
  const receipt = await (await transaction).wait();
  return `${receipt.gasUsed.toLocaleString("en-US")} gas`;
}

async function main() {
  const [owner, relayer, ...accounts] = await ethers.getSigners();
  const voters = accounts.slice(0, 3);
  const choices = [0, 1, 0];

  console.log("1. Deploy");
  const { election, hasher, verifier } = await deployElection("Demo election", CANDIDATES);
  for (const [name, contract] of Object.entries({ hasher, verifier, election })) {
    console.log(`   ${name}: ${await gasUsed(contract.deploymentTransaction())}`);
  }

  console.log("\n2. Register: each voter's address is public, but only the hash of their secret");
  await (await election.connect(owner).addVoters(voters)).wait();
  const identities = voters.map(() => createIdentity());
  for (const [i, voter] of voters.entries()) {
    const gas = await gasUsed(election.connect(voter).register(identities[i].commitment));
    console.log(`   ${voter.address} registered leaf ${i} (${gas})`);
  }

  await (await election.startVoting()).wait();
  console.log(`\n3. Voting opens with root ${await election.merkleRoot()}`);

  console.log(`\n4. Vote: every transaction comes from the relayer ${relayer.address}`);
  const leaves = [...(await election.getCommitments())];
  const electionId = await election.electionId();
  for (const [i, { secret }] of identities.entries()) {
    const start = performance.now();
    const { args } = await proveVote({
      secret,
      leaves,
      leafIndex: i,
      electionId,
      vote: choices[i],
    });
    const elapsed = Math.round(performance.now() - start);
    const gas = await gasUsed(election.connect(relayer).castVote(...args));
    console.log(`   nullifier ${args[1].slice(0, 12)}... voted ${CANDIDATES[choices[i]]}`);
    console.log(`   proved in ${elapsed} ms, ${gas}`);
  }

  console.log("\n5. The first voter tries again with a fresh proof for the other candidate");
  const second = await proveVote({
    secret: identities[0].secret,
    leaves,
    leafIndex: 0,
    electionId,
    vote: 1,
  });
  const outcome = await election
    .connect(relayer)
    .castVote.staticCall(...second.args)
    .then(() => "accepted", (error) => error.message);
  if (!outcome.includes("Already voted")) throw new Error(`Unexpected outcome: ${outcome}`);
  console.log("   rejected: Already voted");

  await (await election.endVoting()).wait();
  console.log("\n6. Tally");
  const { names, votes } = await election.getCandidates();
  names.forEach((name, i) => console.log(`   ${name}: ${votes[i]}`));
}

main()
  .then(() => process.exit(0)) // snarkjs keeps its worker threads alive
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
