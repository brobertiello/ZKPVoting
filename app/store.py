"""SQLite bookkeeping.

Nothing here is authoritative. The chain holds the election; this file only
remembers which contract address the app is pointed at and keeps a copy of
final tallies so they survive a restart of the local development chain.
"""

import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone

from . import config

SCHEMA = """
CREATE TABLE IF NOT EXISTS elections (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    address     TEXT    NOT NULL,
    chain_id    INTEGER NOT NULL,
    title       TEXT    NOT NULL,
    created_at  TEXT    NOT NULL,
    ended_at    TEXT,
    results     TEXT
)
"""


def _connect():
    config.DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(config.DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def init():
    with closing(_connect()) as conn, conn:
        conn.execute(SCHEMA)


def add_election(address, chain_id, title):
    with closing(_connect()) as conn, conn:
        conn.execute(
            "INSERT INTO elections (address, chain_id, title, created_at) VALUES (?, ?, ?, ?)",
            (address, chain_id, title, _now()),
        )


def current_election():
    """The most recently created election, whether or not it has ended."""
    with closing(_connect()) as conn:
        row = conn.execute("SELECT * FROM elections ORDER BY id DESC LIMIT 1").fetchone()
    return dict(row) if row else None


def archive_results(address, candidates, registered, total_votes):
    """Record the final tally of an election when the operator closes it."""
    results = {"candidates": candidates, "registered": registered, "totalVotes": total_votes}
    with closing(_connect()) as conn, conn:
        conn.execute(
            "UPDATE elections SET ended_at = ?, results = ? WHERE address = ?",
            (_now(), json.dumps(results), address),
        )


def archived_elections():
    with closing(_connect()) as conn:
        rows = conn.execute(
            "SELECT * FROM elections WHERE ended_at IS NOT NULL ORDER BY id DESC"
        ).fetchall()
    return [{**dict(row), "results": json.loads(row["results"])} for row in rows]


def delete_archived(election_id):
    with closing(_connect()) as conn, conn:
        conn.execute(
            "DELETE FROM elections WHERE id = ? AND ended_at IS NOT NULL", (election_id,)
        )
