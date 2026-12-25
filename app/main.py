"""Flask application: serves the pages and a small JSON API.

Run with `flask --app app.main run --port 5001`.

The admin routes are not authenticated. They act with the operator key from
.env, so this server is meant to run on localhost for a demo, not to be exposed.
"""

from functools import wraps

from flask import Flask, jsonify, render_template, request

from . import chain, config, store

app = Flask(__name__)
app.config["TEMPLATES_AUTO_RELOAD"] = True  # a local demo: pick up template edits without a restart
store.init()

MAX_CANDIDATES = 20


def api(view):
    """Turn expected failures into JSON error responses."""

    @wraps(view)
    def wrapper(*args, **kwargs):
        try:
            return jsonify(view(*args, **kwargs))
        except chain.ChainError as error:
            return jsonify({"error": str(error)}), 400
        except (KeyError, TypeError, ValueError) as error:
            return jsonify({"error": f"Malformed request: {error}"}), 400
        except Exception as error:  # node unreachable, RPC failure
            if not chain.is_connected():
                message = f"Cannot reach the Ethereum node at {config.RPC_URL}"
                return jsonify({"error": message}), 503
            return jsonify({"error": str(error)}), 500

    return wrapper


def current_address():
    """Address of the current election, or None if there isn't one on this chain."""
    record = store.current_election()
    if not record or record["chain_id"] != chain.chain_id():
        return None
    return record["address"] if chain.exists(record["address"]) else None


def require_election():
    address = current_address()
    if not address:
        raise chain.ChainError("There is no election on this chain yet")
    return address


def browser_config():
    """Static facts the page scripts need before their first API call."""
    connected = chain.is_connected()
    try:
        abi = chain.election_abi()
    except chain.ChainError:
        abi = []
    return {
        "rpcUrl": config.RPC_URL,
        "chainId": chain.chain_id() if connected else None,
        "localChain": chain.is_local_chain() if connected else False,
        "electionAbi": abi,
    }


# --- pages -------------------------------------------------------------------


@app.route("/")
def ballot_page():
    return render_template("ballot.html", page="ballot", app_config=browser_config())


@app.route("/record")
def record_page():
    return render_template("record.html", page="record", app_config=browser_config())


@app.route("/how-it-works")
def explainer_page():
    return render_template("how_it_works.html", page="how", app_config=browser_config())


@app.route("/admin")
def admin_page():
    return render_template("admin.html", page="admin", app_config=browser_config())


# --- public API --------------------------------------------------------------


@app.get("/api/election")
@api
def get_election():
    if not chain.is_connected():
        return {"node": {"connected": False, "rpcUrl": config.RPC_URL}, "election": None}
    address = current_address()
    return {
        "node": {
            "connected": True,
            "rpcUrl": config.RPC_URL,
            "chainId": chain.chain_id(),
            "local": chain.is_local_chain(),
        },
        "election": chain.election_state(address) if address else None,
    }


@app.get("/api/election/commitments")
@api
def get_commitments():
    return {"commitments": chain.commitments(require_election())}


@app.get("/api/election/voters/<voter>")
@api
def get_voter(voter):
    return chain.voter_status(require_election(), voter)


@app.get("/api/election/record")
@api
def get_record():
    return chain.public_record(require_election())


@app.get("/api/node/accounts")
@api
def get_node_accounts():
    """Unlocked test accounts of a local development node, minus the operator."""
    if not chain.is_local_chain():
        return {"accounts": []}
    operator = chain.operator().address
    return {"accounts": [a for a in chain.node_accounts() if a != operator]}


@app.post("/api/relay")
@api
def relay_vote():
    """Submit a vote on the voter's behalf.

    The body carries only public values: the candidate index, the nullifier
    hash, and the proof. The server learns nothing that the chain will not
    publish anyway, apart from the network address the request came from.
    """
    body = request.get_json(force=True)
    vote = int(body["vote"])
    nullifier_hash = int(body["nullifierHash"])
    proof = body["proof"]
    a = [int(x) for x in proof["a"]]
    b = [[int(x) for x in pair] for pair in proof["b"]]
    c = [int(x) for x in proof["c"]]
    if len(a) != 2 or len(c) != 2 or len(b) != 2 or any(len(pair) != 2 for pair in b):
        raise ValueError("proof must have the shape a[2], b[2][2], c[2]")
    if not 0 <= nullifier_hash < chain.FIELD_MODULUS:
        raise ValueError("nullifierHash is not a field element")
    return chain.relay_vote(require_election(), vote, nullifier_hash, a, b, c)


# --- election office API -----------------------------------------------------


@app.get("/api/admin/overview")
@api
def admin_overview():
    connected = chain.is_connected()
    return {
        "operator": chain.operator().address if config.OPERATOR_PRIVATE_KEY else None,
        "archive": store.archived_elections(),
        "nodeAccounts": chain.node_accounts() if connected and chain.is_local_chain() else [],
    }


@app.post("/api/admin/election")
@api
def create_election():
    body = request.get_json(force=True)
    title = str(body["title"]).strip()
    candidates = [str(name).strip() for name in body["candidates"] if str(name).strip()]
    voters = chain.parse_addresses(body.get("voters", []))

    if not title:
        raise chain.ChainError("Give the election a title")
    if len(candidates) < 2:
        raise chain.ChainError("An election needs at least two candidates")
    if len(candidates) > MAX_CANDIDATES:
        raise chain.ChainError(f"At most {MAX_CANDIDATES} candidates")
    if len(set(candidates)) != len(candidates):
        raise chain.ChainError("Candidate names must be different from each other")

    address = chain.deploy_election(title, candidates, voters)
    store.add_election(address, chain.chain_id(), title)
    return {"address": address}


@app.post("/api/admin/voters")
@api
def add_voters():
    voters = chain.parse_addresses(request.get_json(force=True)["voters"])
    if not voters:
        raise chain.ChainError("Enter at least one address")
    chain.add_voters(require_election(), voters)
    return {"added": voters}


@app.post("/api/admin/start")
@api
def start_voting():
    address = require_election()
    chain.start_voting(address)
    return chain.election_state(address)


@app.post("/api/admin/end")
@api
def end_voting():
    address = require_election()
    chain.end_voting(address)
    state = chain.election_state(address)
    store.archive_results(address, state["candidates"], state["registered"], state["totalVotes"])
    return state


@app.delete("/api/admin/archive/<int:election_id>")
@api
def delete_archived(election_id):
    store.delete_archived(election_id)
    return {"deleted": election_id}


if __name__ == "__main__":
    app.run(port=5001, debug=True)
