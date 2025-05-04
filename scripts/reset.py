from web3 import Web3
import json
import os
from dotenv import load_dotenv
from solcx import compile_standard, install_solc

load_dotenv()

# Install specific solc version
install_solc("0.8.0")

# Contract source code
CONTRACT_SOURCE = """
// SPDX-License-Identifier: MIT
pragma solidity ^0.8.0;

contract Voting {
    struct Candidate {
        string name;
        uint256 voteCount;
    }
    
    Candidate[] public candidates;
    mapping(address => bool) public hasVoted;
    
    event Voted(uint256 candidateIndex);
    
    function addCandidate(string memory _name) public {
        candidates.push(Candidate({
            name: _name,
            voteCount: 0
        }));
    }
    
    function vote(uint256 _candidateIndex) public {
        require(!hasVoted[msg.sender], "Already voted");
        require(_candidateIndex < candidates.length, "Invalid candidate index");
        
        candidates[_candidateIndex].voteCount++;
        hasVoted[msg.sender] = true;
        
        emit Voted(_candidateIndex);
    }
    
    function getCandidateCount() public view returns (uint256) {
        return candidates.length;
    }
    
    function getCandidate(uint256 _index) public view returns (string memory name, uint256 voteCount) {
        require(_index < candidates.length, "Invalid candidate index");
        Candidate memory candidate = candidates[_index];
        return (candidate.name, candidate.voteCount);
    }
}
"""

def deploy_contract():
    # Connect to Ganache
    w3 = Web3(Web3.HTTPProvider(os.getenv('ETHEREUM_NODE_URL')))
    
    if not w3.is_connected():
        print("Failed to connect to Ganache")
        return

    # Get the account from private key
    account = w3.eth.account.from_key(os.getenv('PRIVATE_KEY'))
    print(f"Using account: {account.address}")

    # Compile the contract
    compiled_sol = compile_standard(
        {
            "language": "Solidity",
            "sources": {
                "Voting.sol": {
                    "content": CONTRACT_SOURCE
                }
            },
            "settings": {
                "outputSelection": {
                    "*": {
                        "*": ["abi", "metadata", "evm.bytecode", "evm.sourceMap"]
                    }
                }
            }
        },
        solc_version="0.8.0"
    )
    
    # Get bytecode and abi
    bytecode = compiled_sol["contracts"]["Voting.sol"]["Voting"]["evm"]["bytecode"]["object"]
    abi = compiled_sol["contracts"]["Voting.sol"]["Voting"]["abi"]

    # Create contract instance
    Voting = w3.eth.contract(abi=abi, bytecode=bytecode)

    # Build constructor transaction
    construct_txn = Voting.constructor().build_transaction({
        'from': account.address,
        'nonce': w3.eth.get_transaction_count(account.address),
        'gas': 2000000,
        'gasPrice': w3.eth.gas_price
    })

    # Sign the transaction
    signed_txn = w3.eth.account.sign_transaction(construct_txn, os.getenv('PRIVATE_KEY'))

    # Send the transaction
    tx_hash = w3.eth.send_raw_transaction(signed_txn.rawTransaction)
    print(f"Transaction hash: {tx_hash.hex()}")

    # Wait for transaction receipt
    tx_receipt = w3.eth.wait_for_transaction_receipt(tx_hash)
    contract_address = tx_receipt.contractAddress
    print(f"Contract deployed at: {contract_address}")

    # Update .env file with new contract address
    with open('.env', 'r') as file:
        lines = file.readlines()

    with open('.env', 'w') as file:
        for line in lines:
            if line.startswith('CONTRACT_ADDRESS='):
                file.write(f'CONTRACT_ADDRESS={contract_address}\n')
            else:
                file.write(line)

    print("Updated .env file with new contract address")

    # Add initial candidates
    contract = w3.eth.contract(address=contract_address, abi=abi)
    
    # Add candidates
    candidates = ["Candidate 1", "Candidate 2", "Candidate 3"]
    for candidate in candidates:
        tx = contract.functions.addCandidate(candidate).build_transaction({
            'from': account.address,
            'nonce': w3.eth.get_transaction_count(account.address),
            'gas': 2000000,
            'gasPrice': w3.eth.gas_price
        })
        
        signed_tx = w3.eth.account.sign_transaction(tx, os.getenv('PRIVATE_KEY'))
        tx_hash = w3.eth.send_raw_transaction(signed_tx.rawTransaction)
        w3.eth.wait_for_transaction_receipt(tx_hash)
        print(f"Added candidate: {candidate}")

    print("Reset complete! New contract deployed with fresh candidates.")

if __name__ == "__main__":
    deploy_contract() 