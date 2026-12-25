"""Everything the server does on-chain.

The server plays two roles, both with the operator key:

* election office: deploys the contracts, manages the voter roll, and moves the
  election between phases;
* relayer: submits `castVote` transactions on behalf of voters, so that a
  voter's own address never appears next to their ballot.

The relayer cannot forge or alter a vote. The candidate index is a public input
of the Groth16 proof, so changing it invalidates the proof.
"""

import json
import threading
from functools import lru_cache

from eth_account import Account
from web3 import Web3
from web3.exceptions import ContractLogicError

from . import config

PHASES = ("registration", "voting", "ended")

# BN254 scalar field. Every public signal of the proof must be below this.
FIELD_MODULUS = 21888242871839275222246405745257275088548364400416034343698204186575808495617


class ChainError(Exception):
    """A chain interaction failed in a way worth showing to the user."""


# Transactions from the operator account are sent one at a time so that two
# concurrent requests never pick the same nonce.
_send_lock = threading.Lock()


@lru_cache(maxsize=1)
def w3():
    return Web3(Web3.HTTPProvider(config.RPC_URL, request_kwargs={"timeout": 30}))


def is_connected():
    try:
        return w3().is_connected()
    except Exception:
        return False


def chain_id():
    return w3().eth.chain_id


def is_local_chain():
    return chain_id() in config.LOCAL_CHAIN_IDS


@lru_cache(maxsize=1)
def _load_artifacts(modified):
    return json.loads(config.ARTIFACTS_PATH.read_text())


def artifacts():
    """Compiled contracts. Reloaded when the file changes, because a circuit
    rebuild produces a new verifier that must match the proving key the
    browser downloads."""
    if not config.ARTIFACTS_PATH.exists():
        raise ChainError(
            "Compiled contracts not found. Run `npm run build` to generate "
            f"{config.ARTIFACTS_PATH.name}."
        )
    return _load_artifacts(config.ARTIFACTS_PATH.stat().st_mtime_ns)


def election_abi():
    return artifacts()["Election"]["abi"]


def operator():
    if not config.OPERATOR_PRIVATE_KEY:
        raise ChainError("OPERATOR_PRIVATE_KEY is not set. Copy .env.example to .env.")
    return Account.from_key(config.OPERATOR_PRIVATE_KEY)


def node_accounts():
    """Accounts the node itself holds keys for. Only non-empty on development nodes."""
    try:
        return list(w3().eth.accounts)
    except Exception:
        return []


def _revert_reason(error):
    message = str(error.args[0]) if error.args else str(error)
    for prefix in ("execution reverted: ", "execution reverted"):
        if prefix in message:
            message = message.split(prefix, 1)[1]
            break
    # Hardhat phrases reverts as "... reverted with reason string 'Already voted'".
    if "reason string '" in message:
        message = message.split("reason string '", 1)[1].rsplit("'", 1)[0]
    return message.strip() or "Transaction reverted"


def _send(build):
    """Sign and send one transaction from the operator; return its receipt.

    `build` receives the base transaction fields and returns the full
    transaction dict. Gas is estimated by web3, which also means a transaction
    that would revert is rejected here with its reason instead of being mined.
    """
    account = operator()
    web3 = w3()
    with _send_lock:
        try:
            tx = build({
                "from": account.address,
                "nonce": web3.eth.get_transaction_count(account.address, "pending"),
            })
        except ContractLogicError as error:
            raise ChainError(_revert_reason(error)) from error
        signed = account.sign_transaction(tx)
        raw = getattr(signed, "rawTransaction", None) or signed.raw_transaction
        tx_hash = web3.eth.send_raw_transaction(raw)
        receipt = web3.eth.wait_for_transaction_receipt(tx_hash, timeout=120)
    if receipt.status != 1:
        raise ChainError("Transaction was mined but reverted")
    return receipt


def _deploy(name, *args):
    artifact = artifacts()[name]
    factory = w3().eth.contract(abi=artifact["abi"], bytecode=artifact["bytecode"])
    receipt = _send(lambda base: factory.constructor(*args).build_transaction(base))
    return receipt.contractAddress


def election(address):
    return w3().eth.contract(address=Web3.to_checksum_address(address), abi=election_abi())


def exists(address):
    """False when the address holds no code, e.g. after the local chain was restarted."""
    return len(w3().eth.get_code(Web3.to_checksum_address(address))) > 0


def parse_addresses(values):
    """Checksum and de-duplicate a list of addresses, rejecting malformed ones."""
    seen, result = set(), []
    for value in values:
        value = value.strip()
        if not value:
            continue
        if not Web3.is_address(value):
            raise ChainError(f"Not an Ethereum address: {value}")
        address = Web3.to_checksum_address(value)
        if address not in seen:
            seen.add(address)
            result.append(address)
    return result


# --- election office ---------------------------------------------------------


def deploy_election(title, candidates, voters):
    """Deploy the hasher, the proof verifier, and the election that uses them."""
    hasher = _deploy("PoseidonT3")
    verifier = _deploy("Groth16Verifier")
    address = _deploy("Election", title, candidates, verifier, hasher)
    if voters:
        add_voters(address, voters)
    return address


def add_voters(address, voters):
    contract = election(address)
    return _send(lambda base: contract.functions.addVoters(voters).build_transaction(base))


def start_voting(address):
    contract = election(address)
    return _send(lambda base: contract.functions.startVoting().build_transaction(base))


def end_voting(address):
    contract = election(address)
    return _send(lambda base: contract.functions.endVoting().build_transaction(base))


# --- relayer -----------------------------------------------------------------


def relay_vote(address, vote, nullifier_hash, a, b, c):
    """Submit a voter's proof. The operator pays the gas; the voter stays off-chain."""
    contract = election(address)
    receipt = _send(
        lambda base: contract.functions.castVote(vote, nullifier_hash, a, b, c)
        .build_transaction(base)
    )
    return {
        "txHash": receipt.transactionHash.hex(),
        "blockNumber": receipt.blockNumber,
        "gasUsed": receipt.gasUsed,
        "relayer": operator().address,
    }


# --- reads -------------------------------------------------------------------


def election_state(address):
    contract = election(address)
    names, votes = contract.functions.getCandidates().call()
    return {
        "address": contract.address,
        "title": contract.functions.title().call(),
        "phase": PHASES[contract.functions.phase().call()],
        "owner": contract.functions.owner().call(),
        "electionId": str(contract.functions.electionId().call()),
        "merkleRoot": str(contract.functions.merkleRoot().call()),
        "treeDepth": contract.functions.TREE_DEPTH().call(),
        "registered": contract.functions.registeredCount().call(),
        "totalVotes": contract.functions.totalVotes().call(),
        "candidates": [
            {"id": index, "name": name, "votes": count}
            for index, (name, count) in enumerate(zip(names, votes))
        ],
    }


def commitments(address):
    """All identity commitments, in leaf order. Public: this is the Merkle tree's input."""
    return [str(value) for value in election(address).functions.getCommitments().call()]


def voter_status(address, voter):
    contract = election(address)
    voter = Web3.to_checksum_address(voter)
    return {
        "address": voter,
        "eligible": contract.functions.eligible(voter).call(),
        "registered": contract.functions.hasRegistered(voter).call(),
    }


def _logs(event):
    return event.get_logs(fromBlock=0)


def public_record(address):
    """The two public lists the contract leaves behind: who registered, and what was cast.

    Nothing on-chain connects a row of one list to a row of the other. That is
    the property the zero-knowledge proof buys.
    """
    contract = election(address)
    web3 = w3()

    eligible = []
    for log in _logs(contract.events.VotersAdded):
        eligible.extend(log["args"]["voters"])

    registrations = [
        {
            "voter": log["args"]["voter"],
            "commitment": str(log["args"]["identityCommitment"]),
            "leafIndex": log["args"]["leafIndex"],
            "txHash": log["transactionHash"].hex(),
            "blockNumber": log["blockNumber"],
        }
        for log in _logs(contract.events.VoterRegistered)
    ]

    votes = []
    for log in _logs(contract.events.VoteCast):
        tx = web3.eth.get_transaction(log["transactionHash"])
        votes.append({
            "nullifierHash": str(log["args"]["nullifierHash"]),
            "vote": log["args"]["vote"],
            "sender": tx["from"],
            "txHash": log["transactionHash"].hex(),
            "blockNumber": log["blockNumber"],
        })

    return {"eligible": eligible, "registrations": registrations, "votes": votes}
