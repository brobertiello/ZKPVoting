# On-Chain Voting System with Zero-Knowledge Proofs

## Demo Video
[![ZKP Voting Demo Video](https://img.youtube.com/vi/C0251_z7eds/0.jpg)](https://www.youtube.com/watch?v=C0251_z7eds)

## Overview
This project implements a secure on-chain voting system using Zero-Knowledge Proofs (ZKP) to ensure voter privacy and system integrity. The system allows voters to cast votes anonymously while maintaining the ability to verify the validity of each vote without revealing the voter's identity.

## Key Features
- **Anonymous Voting**: Voters can cast votes without revealing their identity
- **Zero-Knowledge Proofs**: Cryptographic proofs ensure vote validity without revealing voter information
- **Smart Contract Integration**: All voting logic is implemented on-chain
- **Web3 Integration**: Seamless connection with Ethereum blockchain
- **User-Friendly Interface**: Intuitive web interface for voting and administration
- **Real-time Results**: Instant vote counting and result display
- **Secure Authentication**: Web3 wallet integration for secure voter identification

## Technical Architecture

### Smart Contracts
- **VotingSystem.sol**: Main contract managing the voting process
- **VoteVerifier.sol**: Handles ZKP verification for votes
- **Verifier.sol**: Implements the Groth16 verification algorithm

### Zero-Knowledge Components
- **Circom Circuits**: Custom circuits for vote proof generation
- **Poseidon Hash**: Used for commitment and nullifier generation
- **Groth16 Protocol**: Used for proof generation and verification

### Frontend
- **React.js**: Modern UI framework
- **Web3.js**: Blockchain interaction
- **Material-UI**: Component library for consistent design

### Backend
- **Python**: Scripts for proof generation and verification
- **Flask**: Web server for API endpoints
- **SQLite**: Local database for development

## Installation

### Prerequisites
- Node.js (v14 or higher)
- Python 3.8+
- MetaMask or other Web3 wallet
- Git
- Ganache (for local blockchain development)

### Setup Steps
1. Clone the repository and create virtual environment:
```bash
# Clone repository
git clone https://github.com/yourusername/voting-system.git
cd voting-system

# Create and activate virtual environment
python -m venv venv

# On Windows:
venv\Scripts\activate
# On Unix or MacOS:
source venv/bin/activate
```

2. Install Python dependencies:
```bash
# Install required packages
pip install -r requirements.txt
```

3. Set up the database:
```bash
# Initialize SQLite database
python app/init_db.py
```

4. Install and compile Circom circuits:
```bash
# Install circom and snarkjs
npm install -g circom snarkjs

# Compile circuits
cd circuits
circom vote.circom --r1cs --wasm --sym -o build
snarkjs plonk setup build/vote.r1cs pot12_final.ptau build/vote_final.zkey
snarkjs zkey export verificationkey build/vote_final.zkey verification_key.json
cd ..
```

5. Set up Ganache:
```bash
# Install Ganache globally
npm install -g ganache

# Start Ganache with specific configuration
ganache --port 8545 --chain.chainId 1337 --database.dbPath ./ganache-db
```

6. Configure MetaMask:
   - Open MetaMask
   - Add a new network:
     - Network Name: Ganache
     - RPC URL: http://127.0.0.1:8545
     - Chain ID: 1337
     - Currency Symbol: ETH
   - Import a Ganache account using its private key

7. Deploy smart contracts:
```bash
# Deploy to Ganache network
npx hardhat run scripts/deploy.js --network ganache
```

8. Configure environment:
```bash
# Create and edit environment file
cp .env.example .env
# Edit .env with your configuration:
# - Add Ganache RPC URL: http://127.0.0.1:8545
# - Add deployed contract addresses from the deployment output
# - Set network to 'ganache'
```

The project structure is organized as follows:
```
voting-system/
├── app/                    # Flask application
│   ├── main.py            # Main application entry point
│   ├── templates/         # HTML templates
│   ├── static/           # Static assets
│   └── init_db.py        # Database initialization
├── circuits/              # Zero-knowledge circuits
│   ├── vote.circom       # Main voting circuit
│   └── build/            # Compiled circuit artifacts
├── contracts/            # Smart contracts
│   ├── VotingSystem.sol  # Main voting contract
│   └── Verifier.sol      # ZKP verification contract
├── scripts/              # Utility scripts
│   ├── deploy.js         # Contract deployment
│   ├── generate_proof.py # ZKP generation
│   └── verify_proof.py   # ZKP verification
├── requirements.txt      # Python dependencies
└── voting_history.db     # SQLite database
```

## Usage

### Environment Setup
1. Create and activate a virtual environment:
```bash
# Create virtual environment
python -m venv venv

# Activate virtual environment
# On Windows:
venv\Scripts\activate
# On Unix or MacOS:
source venv/bin/activate
```

2. Install dependencies:
```bash
# Install Python dependencies
pip install -r requirements.txt

# Install Node.js dependencies (for frontend)
cd frontend
npm install
cd ..
```

### Starting the Application
1. Ensure you're in the virtual environment and have all dependencies installed

2. Start the Flask application:
```bash
# From the project root directory
flask --app main run
```

3. Access the application at `http://localhost:5000`

### Voting Process
1. Connect your Web3 wallet
2. Navigate to the active election
3. Select your vote
4. Generate and submit your ZKP
5. Confirm the transaction

### Admin Functions
1. Create new elections
2. Set voting parameters
3. Monitor vote counts
4. End elections
5. View results

## Security Features
- **Zero-Knowledge Proofs**: Ensures vote validity without revealing voter identity
- **Smart Contract Security**: Implements best practices for on-chain security
- **Input Validation**: Comprehensive validation of all user inputs
- **Access Control**: Role-based access control for admin functions
- **Gas Optimization**: Efficient smart contract design for cost-effective voting

## Testing
```bash
# Run frontend tests
cd frontend
npm test

# Run backend tests
cd backend
python -m pytest

# Run smart contract tests
npx hardhat test
```

## Deployment
1. Configure network settings in `hardhat.config.js`:
```javascript
module.exports = {
  networks: {
    ganache: {
      url: "http://127.0.0.1:8545",
      chainId: 1337,
      accounts: {
        mnemonic: "your ganache mnemonic"
      }
    }
  }
};
```

2. Deploy smart contracts:
```bash
# Deploy to Ganache
npx hardhat run scripts/deploy.js --network ganache
```

3. Update environment configuration with deployed contract addresses

4. Start the application:
```bash
flask --app main run
```

## Project Structure
```
voting-system/
├── contracts/           # Smart contracts
├── circuits/           # ZKP circuits
├── frontend/           # React frontend
├── backend/           # Python backend
├── scripts/           # Utility scripts
└── tests/             # Test files
```

## Future Improvements
- [ ] Support for multiple voting mechanisms
- [ ] Enhanced privacy features
- [ ] Mobile application
- [ ] Cross-chain compatibility
- [ ] Advanced analytics dashboard
- [ ] Integration with other blockchain networks
- [ ] Support for quadratic voting
- [ ] Implementation of vote delegation
- [ ] Enhanced UI/UX improvements
- [ ] Additional security audits
