#!/usr/bin/env bash
#
# Compiles circuits/vote.circom, runs the Groth16 setup, and installs the
# results: the Solidity verifier into contracts/ and the prover files into
# app/static/zk/.
#
# DEVELOPMENT ONLY: both phases of the trusted setup are run here by a single
# party. Whoever runs this script could keep the randomness and forge proofs.
# A real deployment needs a multi-party ceremony, where one honest participant
# is enough.
#
# Each run draws new randomness, so the proving key and Groth16Verifier.sol only
# work as a pair. Run `npm run build` to refresh everything that depends on them.

set -euo pipefail
cd "$(dirname "$0")/.."

BUILD=circuits/build
APP_ZK=app/static/zk
PTAU_POWER=12 # supports up to 2^12 = 4096 constraints

random_hex() { node -p "crypto.randomBytes(32).toString('hex')"; }

rm -rf "$BUILD"
mkdir -p "$BUILD" "$APP_ZK"

echo "Compiling circuit"
npx circom2 circuits/vote.circom --r1cs --wasm --sym --O2 -o "$BUILD"
npx snarkjs r1cs info "$BUILD/vote.r1cs"

echo "Phase 1: powers of tau (independent of the circuit)"
npx snarkjs powersoftau new bn128 "$PTAU_POWER" "$BUILD/pot_0.ptau"
npx snarkjs powersoftau contribute "$BUILD/pot_0.ptau" "$BUILD/pot_1.ptau" \
  --name="development" -e="$(random_hex)"
npx snarkjs powersoftau prepare phase2 "$BUILD/pot_1.ptau" "$BUILD/pot_final.ptau"

echo "Phase 2: Groth16 keys for this circuit"
npx snarkjs groth16 setup "$BUILD/vote.r1cs" "$BUILD/pot_final.ptau" "$BUILD/vote_0.zkey"
npx snarkjs zkey contribute "$BUILD/vote_0.zkey" "$BUILD/vote_final.zkey" \
  --name="development" -e="$(random_hex)"
npx snarkjs zkey verify "$BUILD/vote.r1cs" "$BUILD/pot_final.ptau" "$BUILD/vote_final.zkey"

npx snarkjs zkey export verificationkey "$BUILD/vote_final.zkey" "$BUILD/verification_key.json"
npx snarkjs zkey export solidityverifier "$BUILD/vote_final.zkey" contracts/Groth16Verifier.sol

cp "$BUILD/vote_js/vote.wasm" "$BUILD/vote_final.zkey" "$BUILD/verification_key.json" "$APP_ZK/"
echo "Installed prover files in $APP_ZK"
