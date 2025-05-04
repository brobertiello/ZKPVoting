import json
import os
import sys
import random
from web3 import Web3
from eth_account import Account
import subprocess

def generate_voter_secret():
    """Generate a random voter secret."""
    return random.randint(1, 2**32 - 1)

def generate_nullifier(voter_secret):
    """Generate a nullifier from the voter secret using Poseidon hash."""
    # Use snarkjs to generate the nullifier hash
    cmd = f"snarkjs calculatewitness --wasm circuits/build/vote.wasm --input nullifier.json"
    subprocess.run(cmd, shell=True, check=True)
    
    with open("witness.wtns", "r") as f:
        witness = json.load(f)
    return witness["nullifier"]

def generate_commitment(voter_secret, vote):
    """Generate a commitment from the voter secret and vote using Poseidon hash."""
    # Create input file for snarkjs
    input_data = {
        "voterSecret": str(voter_secret),
        "vote": str(vote)
    }
    with open("commitment.json", "w") as f:
        json.dump(input_data, f)
    
    # Generate commitment using snarkjs
    cmd = f"snarkjs calculatewitness --wasm circuits/build/vote.wasm --input commitment.json"
    subprocess.run(cmd, shell=True, check=True)
    
    with open("witness.wtns", "r") as f:
        witness = json.load(f)
    return witness["commitment"]

def generate_proof(voter_secret, vote):
    """Generate a zero-knowledge proof for the vote using snarkjs."""
    # Create input file for the circuit
    input_data = {
        "voterSecret": str(voter_secret),
        "vote": str(vote)
    }
    with open("input.json", "w") as f:
        json.dump(input_data, f)
    
    # Generate the witness
    cmd = f"snarkjs calculatewitness --wasm circuits/build/vote.wasm --input input.json"
    subprocess.run(cmd, shell=True, check=True)
    
    # Generate the proof
    cmd = f"snarkjs groth16 prove circuits/build/vote_final.zkey witness.wtns proof.json public.json"
    subprocess.run(cmd, shell=True, check=True)
    
    # Load and format the proof
    with open("proof.json", "r") as f:
        proof = json.load(f)
    
    with open("public.json", "r") as f:
        public = json.load(f)
    
    return {
        "a": proof["pi_a"],
        "b": proof["pi_b"],
        "c": proof["pi_c"],
        "input": public
    }

def main():
    if len(sys.argv) != 2:
        print("Usage: python generate_proof.py <vote>")
        print("Vote should be 0 or 1")
        sys.exit(1)
    
    try:
        vote = int(sys.argv[1])
        if vote not in [0, 1]:
            raise ValueError
    except ValueError:
        print("Vote must be 0 or 1")
        sys.exit(1)
    
    # Generate voter secret
    voter_secret = generate_voter_secret()
    
    # Generate proof
    proof = generate_proof(voter_secret, vote)
    
    # Save proof to file
    with open("proof.json", "w") as f:
        json.dump(proof, f, indent=2)
    
    print(f"Proof generated and saved to proof.json")
    print(f"Voter secret: {voter_secret}")
    print(f"Vote: {vote}")
    print(f"Nullifier: {proof['input'][0]}")
    print(f"Commitment: {proof['input'][1]}")

if __name__ == "__main__":
    main() 