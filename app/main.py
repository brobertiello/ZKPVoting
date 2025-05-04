from flask import Flask, render_template, request, jsonify
from web3 import Web3
import json
import os
from dotenv import load_dotenv
from solcx import compile_standard, install_solc
from pathlib import Path
import sqlite3
from datetime import datetime

# Get the project root directory
PROJECT_ROOT = Path(__file__).parent.parent
load_dotenv(PROJECT_ROOT / '.env')

app = Flask(__name__)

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
    bool public isActive;
    
    event Voted(uint256 candidateIndex);
    event VotingEnded();
    
    constructor() {
        isActive = true;
    }
    
    function addCandidate(string memory _name) public {
        require(isActive, "Voting has ended");
        candidates.push(Candidate({
            name: _name,
            voteCount: 0
        }));
    }
    
    function vote(uint256 _candidateIndex) public {
        require(isActive, "Voting has ended");
        require(!hasVoted[msg.sender], "Already voted");
        require(_candidateIndex < candidates.length, "Invalid candidate index");
        
        candidates[_candidateIndex].voteCount++;
        hasVoted[msg.sender] = true;
        
        emit Voted(_candidateIndex);
    }
    
    function endVoting() public {
        require(isActive, "Voting has already ended");
        isActive = false;
        emit VotingEnded();
    }
    
    function getCandidateCount() public view returns (uint256) {
        return candidates.length;
    }
    
    function getCandidate(uint256 _index) public view returns (string memory name, uint256 voteCount) {
        require(_index < candidates.length, "Invalid candidate index");
        Candidate memory candidate = candidates[_index];
        return (candidate.name, candidate.voteCount);
    }
    
    function getVotingStatus() public view returns (bool) {
        return isActive;
    }
}
"""

def get_web3():
    w3 = Web3(Web3.HTTPProvider(os.getenv('ETHEREUM_NODE_URL')))
    if not w3.is_connected():
        raise Exception("Failed to connect to Ethereum node")
    return w3

def get_contract():
    w3 = get_web3()
    
    # Always read the latest contract address from .env file
    env_path = PROJECT_ROOT / '.env'
    contract_address = None
    
    if env_path.exists():
        with open(env_path, 'r') as f:
            for line in f:
                if line.startswith('CONTRACT_ADDRESS='):
                    contract_address = line.strip().split('=')[1]
                    break
    
    if not contract_address:
        return None, None
    
    # Compile the contract
    compiled_sol = compile_standard(
        {
            "language": "Solidity",
            "sources": {"Voting.sol": {"content": CONTRACT_SOURCE}},
            "settings": {
                "outputSelection": {
                    "*": {"*": ["abi", "metadata", "evm.bytecode", "evm.sourceMap"]}
                }
            },
        },
        solc_version="0.8.0",
    )
    
    contract_abi = json.loads(compiled_sol["contracts"]["Voting.sol"]["Voting"]["metadata"])["output"]["abi"]
    contract = w3.eth.contract(address=contract_address, abi=contract_abi)
    return contract, contract_abi

@app.route('/')
def index():
    try:
        contract, contract_abi = get_contract()
        if not contract:
            return render_template('index.html', 
                                candidates=[],
                                contract_address='',
                                contract_abi=[],
                                contract_active=False)
        
        # Check if contract is active
        is_active = contract.functions.getVotingStatus().call()
        
        candidates = []
        candidate_count = contract.functions.getCandidateCount().call()
        
        for i in range(candidate_count):
            name, _ = contract.functions.getCandidate(i).call()
            candidates.append({
                'id': i,
                'name': name
            })
        
        return render_template('index.html', 
                            candidates=candidates,
                            contract_address=contract.address,
                            contract_abi=contract_abi,
                            contract_active=is_active)
    except Exception as e:
        return render_template('index.html', 
                            candidates=[],
                            contract_address='',
                            contract_abi=[],
                            contract_active=False,
                            error=str(e))

@app.route('/admin')
def admin():
    try:
        contract, _ = get_contract()
        current_contract = None
        if contract:
            # Get current contract status
            is_active = contract.functions.getVotingStatus().call()
            if is_active:
                candidates = []
                candidate_count = contract.functions.getCandidateCount().call()
                for i in range(candidate_count):
                    name, votes = contract.functions.getCandidate(i).call()
                    candidates.append({
                        'name': name,
                        'votes': votes
                    })
                current_contract = {
                    'address': contract.address,
                    'is_active': is_active,
                    'candidates': candidates
                }
        
        # Get past voting results
        conn = sqlite3.connect(PROJECT_ROOT / 'voting_history.db')
        c = conn.cursor()
        c.execute('SELECT * FROM voting_results ORDER BY end_date DESC')
        past_results = []
        for row in c.fetchall():
            past_results.append({
                'id': row[0],
                'contract_address': row[1],
                'end_date': row[2],
                'results': json.loads(row[3])
            })
        conn.close()
        
        return render_template('admin.html', 
                             current_contract=current_contract,
                             past_results=past_results)
    except Exception as e:
        return render_template('admin.html', 
                             current_contract=None,
                             past_results=[],
                             error=str(e))

@app.route('/deploy', methods=['POST'])
def deploy():
    try:
        data = request.get_json()
        candidates = data.get('candidates', [])
        
        if len(candidates) < 2:
            return jsonify({'success': False, 'error': 'At least 2 candidates are required'})
        
        w3 = get_web3()
        account = w3.eth.account.from_key(os.getenv('PRIVATE_KEY'))
        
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
        
        # Wait for transaction receipt
        tx_receipt = w3.eth.wait_for_transaction_receipt(tx_hash)
        contract_address = tx_receipt.contractAddress
        
        # Update .env file with new contract address
        env_path = PROJECT_ROOT / '.env'
        env_content = []
        
        # Read existing .env file
        if env_path.exists():
            with open(env_path, 'r') as file:
                env_content = file.readlines()
        
        # Update or add CONTRACT_ADDRESS
        contract_address_line = f'CONTRACT_ADDRESS={contract_address}\n'
        contract_address_found = False
        
        for i, line in enumerate(env_content):
            if line.startswith('CONTRACT_ADDRESS='):
                env_content[i] = contract_address_line
                contract_address_found = True
                break
        
        if not contract_address_found:
            env_content.append(contract_address_line)
        
        # Write back to .env file
        with open(env_path, 'w') as file:
            file.writelines(env_content)
        
        # Add candidates
        contract = w3.eth.contract(address=contract_address, abi=abi)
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
        
        return jsonify({
            'success': True,
            'contract_address': contract_address,
            'message': 'Contract deployed successfully with candidates'
        })
        
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        })

@app.route('/vote', methods=['POST'])
def vote():
    try:
        data = request.get_json()
        candidate_id = int(data['candidateId'])
        from_address = data['fromAddress']
        
        contract, _ = get_contract()
        if not contract:
            return jsonify({'success': False, 'error': 'No contract found'}), 400
            
        # Get the vote function data
        data = contract.functions.vote(candidate_id).build_transaction({
            'from': from_address,
            'gas': 2000000,
            'gasPrice': get_web3().eth.gas_price
        })
        
        return jsonify({
            'success': True,
            'data': data
        })
    except Exception as e:
        return jsonify({'success': False, 'error': str(e)}), 400

@app.route('/refresh')
def refresh():
    try:
        contract, contract_abi = get_contract()
        if not contract:
            return jsonify({'success': False, 'error': 'No contract found'})
        
        # Check if contract is active
        is_active = contract.functions.getVotingStatus().call()
        
        candidates = []
        candidate_count = contract.functions.getCandidateCount().call()
        
        for i in range(candidate_count):
            name, _ = contract.functions.getCandidate(i).call()
            candidates.append({
                'id': i,
                'name': name
            })
        
        return jsonify({
            'success': True,
            'candidates': candidates,
            'contract_address': contract.address,
            'is_active': is_active
        })
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        })

@app.route('/end-voting', methods=['POST'])
def end_voting():
    try:
        contract, _ = get_contract()
        if not contract:
            return jsonify({'success': False, 'error': 'No active contract found'})
        
        # Check if voting is already ended
        is_active = contract.functions.getVotingStatus().call()
        if not is_active:
            return jsonify({'success': False, 'error': 'Voting has already ended'})
        
        # Get the admin account
        w3 = get_web3()
        account = w3.eth.account.from_key(os.getenv('PRIVATE_KEY'))
        
        # Build and send the end voting transaction
        tx = contract.functions.endVoting().build_transaction({
            'from': account.address,
            'nonce': w3.eth.get_transaction_count(account.address),
            'gas': 2000000,
            'gasPrice': w3.eth.gas_price
        })
        
        signed_tx = w3.eth.account.sign_transaction(tx, os.getenv('PRIVATE_KEY'))
        tx_hash = w3.eth.send_raw_transaction(signed_tx.rawTransaction)
        w3.eth.wait_for_transaction_receipt(tx_hash)
        
        # Get final results
        candidates = []
        candidate_count = contract.functions.getCandidateCount().call()
        for i in range(candidate_count):
            name, votes = contract.functions.getCandidate(i).call()
            candidates.append({
                'name': name,
                'votes': votes
            })
        
        # Save results to database
        conn = sqlite3.connect(PROJECT_ROOT / 'voting_history.db')
        c = conn.cursor()
        c.execute(
            'INSERT INTO voting_results (contract_address, end_date, results) VALUES (?, ?, ?)',
            (contract.address, datetime.now().isoformat(), json.dumps(candidates))
        )
        conn.commit()
        conn.close()
        
        return jsonify({
            'success': True,
            'message': 'Voting ended successfully',
            'results': candidates
        })
        
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        })

@app.route('/delete-result/<int:result_id>', methods=['DELETE'])
def delete_result(result_id):
    try:
        conn = sqlite3.connect(PROJECT_ROOT / 'voting_history.db')
        c = conn.cursor()
        c.execute('DELETE FROM voting_results WHERE id = ?', (result_id,))
        conn.commit()
        conn.close()
        
        return jsonify({
            'success': True,
            'message': 'Voting result deleted successfully'
        })
    except Exception as e:
        return jsonify({
            'success': False,
            'error': str(e)
        }), 500

# Add SQLite database setup
def init_db():
    db_path = PROJECT_ROOT / 'voting_history.db'
    conn = sqlite3.connect(db_path)
    c = conn.cursor()
    c.execute('''
        CREATE TABLE IF NOT EXISTS voting_results (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            contract_address TEXT NOT NULL,
            end_date TEXT NOT NULL,
            results TEXT NOT NULL
        )
    ''')
    conn.commit()
    conn.close()

# Initialize database when the app starts
init_db()

if __name__ == '__main__':
    app.run(debug=True) 