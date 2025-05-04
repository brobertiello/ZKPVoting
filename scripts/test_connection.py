from web3 import Web3
import os
from dotenv import load_dotenv

load_dotenv()

def main():
    # Connect to Ganache
    w3 = Web3(Web3.HTTPProvider(os.getenv('ETHEREUM_NODE_URL')))
    
    # Check connection
    if w3.is_connected():
        print("Successfully connected to Ganache!")
        
        # Get the account from private key
        private_key = os.getenv('PRIVATE_KEY')
        if private_key:
            account = w3.eth.account.from_key(private_key)
            print(f"Account address: {account.address}")
            print(f"Account balance: {w3.eth.get_balance(account.address)} wei")
        else:
            print("No private key found in .env file")
    else:
        print("Failed to connect to Ganache. Make sure it's running!")

if __name__ == "__main__":
    main() 