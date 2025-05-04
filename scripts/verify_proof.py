import json
import sys
import os
from web3 import Web3
import subprocess

def verify_proof(proof_file):
    """Verify a zero-knowledge proof using snarkjs."""
    # Load proof from file
    with open(proof_file, "r") as f:
        proof = json.load(f)
    
    # Verify the proof format
    required_fields = ["a", "b", "c", "input"]
    for field in required_fields:
        if field not in proof:
            print(f"Error: Missing required field '{field}' in proof")
            return False
    
    if len(proof["a"]) != 2:
        print("Error: Invalid proof format for field 'a'")
        return False
    
    if len(proof["b"]) != 2 or len(proof["b"][0]) != 2 or len(proof["b"][1]) != 2:
        print("Error: Invalid proof format for field 'b'")
        return False
    
    if len(proof["c"]) != 2:
        print("Error: Invalid proof format for field 'c'")
        return False
    
    if len(proof["input"]) != 2:
        print("Error: Invalid proof format for field 'input'")
        return False
    
    # Save proof to temporary file for snarkjs
    with open("temp_proof.json", "w") as f:
        json.dump({
            "pi_a": proof["a"],
            "pi_b": proof["b"],
            "pi_c": proof["c"]
        }, f)
    
    with open("temp_public.json", "w") as f:
        json.dump(proof["input"], f)
    
    # Verify the proof using snarkjs
    cmd = "snarkjs groth16 verify verification_key.json temp_public.json temp_proof.json"
    try:
        result = subprocess.run(cmd, shell=True, capture_output=True, text=True)
        if "OK!" in result.stdout:
            return True
        else:
            print("Proof verification failed:", result.stdout)
            return False
    except subprocess.CalledProcessError as e:
        print("Error during proof verification:", e)
        return False
    finally:
        # Clean up temporary files
        if os.path.exists("temp_proof.json"):
            os.remove("temp_proof.json")
        if os.path.exists("temp_public.json"):
            os.remove("temp_public.json")

def main():
    if len(sys.argv) != 2:
        print("Usage: python verify_proof.py <proof_file>")
        sys.exit(1)
    
    proof_file = sys.argv[1]
    
    if not os.path.exists(proof_file):
        print(f"Error: Proof file '{proof_file}' not found")
        sys.exit(1)
    
    if verify_proof(proof_file):
        print("Proof is valid!")
    else:
        print("Proof is invalid!")
        sys.exit(1)

if __name__ == "__main__":
    main() 