"""Runtime configuration, read from the environment (see .env.example)."""

import os
from pathlib import Path

from dotenv import load_dotenv

APP_DIR = Path(__file__).resolve().parent
ROOT_DIR = APP_DIR.parent

load_dotenv(ROOT_DIR / ".env")

# JSON-RPC endpoint of the chain the election lives on. `npx hardhat node` by default.
RPC_URL = os.getenv("RPC_URL", "http://127.0.0.1:8545")

# Key of the account that deploys elections, administers them, and relays votes.
OPERATOR_PRIVATE_KEY = os.getenv("OPERATOR_PRIVATE_KEY", "")

# Compiled contracts exported by `npm run export:contracts`.
ARTIFACTS_PATH = APP_DIR / "contract_artifacts.json"

# Local bookkeeping only: which contract is the current election, and archived results.
DB_PATH = Path(os.getenv("DB_PATH", ROOT_DIR / "instance" / "elections.db"))

# Chain IDs treated as local development chains (Hardhat, Ganache). The UI only
# offers the node's unlocked test accounts as wallets on these.
LOCAL_CHAIN_IDS = {31337, 1337}
