const { ethers } = require("hardhat");

// Election receives the addresses of the hasher and verifier, so all three are
// ordinary deployments and no bytecode linking is involved.
async function deployElection(title, candidates) {
  const hasher = await ethers.deployContract("PoseidonT3");
  const verifier = await ethers.deployContract("Groth16Verifier");
  const election = await ethers.deployContract("Election", [
    title,
    candidates,
    await verifier.getAddress(),
    await hasher.getAddress(),
  ]);
  await election.waitForDeployment();
  return { election, hasher, verifier };
}

module.exports = { deployElection };
