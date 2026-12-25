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
        # Match the newest row only: a restarted development chain hands out the
        # same contract addresses again, and older tallies must not be overwritten.
        conn.execute(
            "UPDATE elections SET ended_at = ?, results = ? WHERE id = "
            "(SELECT id FROM elections WHERE address = ? ORDER BY id DESC LIMIT 1)",
            (_now(), json.dumps(results), address),
        )


def archived_elections():
    """Closed elections, newest first. `current` marks the one the app still shows."""
    with closing(_connect()) as conn:
        rows = conn.execute(
            "SELECT * FROM elections WHERE ended_at IS NOT NULL ORDER BY id DESC"
        ).fetchall()
        newest = conn.execute("SELECT MAX(id) FROM elections").fetchone()[0]
    return [
        {**dict(row), "results": json.loads(row["results"]), "current": row["id"] == newest}
        for row in rows
    ]


def delete_archived(election_id):
    """Forget a past election's saved tally. The newest election is the one every
    page shows, so it can only be removed once another has replaced it."""
    with closing(_connect()) as conn, conn:
        conn.execute(
            "DELETE FROM elections WHERE id = ? AND ended_at IS NOT NULL "
            "AND id <> (SELECT MAX(id) FROM elections)",
            (election_id,),
        )
