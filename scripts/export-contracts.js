// Collects the ABI and bytecode of every deployed contract into one file, so the
// Python backend can deploy an election without a Solidity toolchain.
const fs = require("node:fs");
const path = require("node:path");
const { artifacts } = require("hardhat");

const CONTRACTS = ["PoseidonT3", "Groth16Verifier", "Election"];
const OUTPUT = path.join(__dirname, "../app/contract_artifacts.json");

async function main() {
  const exported = {};
  for (const name of CONTRACTS) {
    const { abi, bytecode, linkReferences } = await artifacts.readArtifact(name);
    if (Object.keys(linkReferences).length > 0) {
      throw new Error(`${name} needs library linking and cannot be deployed as is`);
    }
    exported[name] = { abi, bytecode };
  }
  fs.writeFileSync(OUTPUT, JSON.stringify(exported, null, 2) + "\n");
  console.log(`Wrote ${CONTRACTS.join(", ")} to ${path.relative(process.cwd(), OUTPUT)}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
