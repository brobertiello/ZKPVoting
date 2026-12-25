const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { expect } = require("chai");
const snarkjs = require("snarkjs");
const { poseidon1, poseidon2 } = require("poseidon-lite");
const {
  FIELD_MODULUS,
  ZK_DIR,
  buildTree,
  createIdentity,
  merklePath,
  proveVote,
} = require("../scripts/lib/zk");

const WASM = path.join(ZK_DIR, "vote.wasm");

describe("Vote circuit", function () {
  const electionId = 123456789n;
  const identities = [createIdentity(11n), createIdentity(22n), createIdentity(33n)];
  const leaves = identities.map((identity) => identity.commitment);
  const tree = buildTree(leaves);

  // Runs only the witness generator, which fails if any constraint is violated.
  function computeWitness(overrides) {
    const input = {
      secret: identities[1].secret,
      ...merklePath(tree, 1),
      electionId,
      vote: 1,
      ...overrides,
    };
    return snarkjs.wtns.calculate(input, WASM, { type: "mem" });
  }

  it("orders its public signals [root, nullifierHash, electionId, vote]", async function () {
    const { proof, publicSignals } = await proveVote({
      secret: identities[2].secret,
      leaves,
      leafIndex: 2,
      electionId,
      vote: 1,
    });

    expect(publicSignals.map(BigInt)).to.deep.equal([
      tree.root,
      poseidon2([identities[2].secret, electionId]),
      electionId,
      1n,
    ]);

    const key = JSON.parse(fs.readFileSync(path.join(ZK_DIR, "verification_key.json")));
    expect(await snarkjs.groth16.verify(key, publicSignals, proof)).to.equal(true);
  });

  it("accepts an honest witness and rejects a path index that is not a bit", async function () {
    await computeWitness({});

    const { pathIndices } = merklePath(tree, 1);
    pathIndices[0] = 2;
    let error;
    await computeWitness({ pathIndices }).catch((e) => (error = e));
    expect(error?.message).to.match(/Assert Failed.*MerkleRoot/s);
  });

  it("gives one identity unrelated nullifiers in different elections", async function () {
    const prove = (id) =>
      proveVote({ secret: 11n, leaves, leafIndex: 0, electionId: id, vote: 0 });
    const [first, again, other] = [await prove(1n), await prove(1n), await prove(2n)];

    expect(first.publicSignals[1]).to.equal(again.publicSignals[1]);
    expect(first.publicSignals[1]).to.not.equal(other.publicSignals[1]);
  });

  it("uses the same Poseidon as the browser bundle", function () {
    const bundle = path.join(__dirname, "../app/static/vendor/poseidon.min.js");
    const browser = vm.createContext({ atob });
    vm.runInContext(fs.readFileSync(bundle, "utf8"), browser);

    for (const value of [0n, 1n, FIELD_MODULUS - 1n]) {
      expect(browser.poseidon1([value])).to.equal(poseidon1([value]));
      expect(browser.poseidon2([value, 7n])).to.equal(poseidon2([value, 7n]));
    }
  });
});
