"use strict";

/* The public record: the voter roll and the ballot box, as the chain shows them. */

(() => {
  const { $, el, api, hex, short, shortField } = UI;

  let election = null;
  let record = null;

  function emptyRow(columns, text) {
    return el("tr", {}, el("td", { className: "muted wrap-ok", colSpan: columns, textContent: text }));
  }

  function render() {
    const eligible = record.eligible.length;
    $("#roll-summary").textContent =
      `${record.registrations.length} of ${eligible} eligible ${eligible === 1 ? "address" : "addresses"} registered. ` +
      "A commitment is a hash of a voting key, tied to an address but not to a ballot.";
    $("#box-summary").textContent =
      `${UI.plural(record.votes.length, "ballot")} accepted. ` +
      "Each was sent by the relayer and carries a nullifier instead of a voter.";

    $("#roll-rows").replaceChildren(
      ...(record.registrations.length
        ? record.registrations.map((entry) => el("tr", {},
            el("td", { className: "num", textContent: entry.leafIndex }),
            el("td", {}, UI.mono(entry.voter, short(entry.voter))),
            el("td", {}, UI.mono(hex(entry.commitment), shortField(entry.commitment))),
            el("td", { className: "num", textContent: entry.blockNumber })))
        : [emptyRow(4, "Nobody has registered yet.")]),
    );

    const highlighted = location.hash.slice(1);
    $("#box-rows").replaceChildren(
      ...(record.votes.length
        ? record.votes.map((entry) => {
            const row = el("tr", {},
              el("td", {}, UI.mono(hex(entry.nullifierHash), shortField(entry.nullifierHash))),
              el("td", { textContent: election.candidates[entry.vote]?.name ?? `#${entry.vote}` }),
              el("td", {}, UI.mono(entry.sender, short(entry.sender))),
              el("td", { className: "num", textContent: entry.blockNumber }));
            if (entry.nullifierHash === highlighted) row.style.background = "var(--flag)";
            return row;
          })
        : [emptyRow(4, election.phase === "registration"
            ? "Voting has not opened."
            : "No ballots have been cast yet.")]),
    );
  }

  function checkRoot() {
    const leaves = record.registrations.map((entry) => BigInt(entry.commitment));
    const started = performance.now();
    const tree = ZK.buildTree(leaves, election.treeDepth);
    const elapsed = Math.round(performance.now() - started);
    const matches = tree.root.toString() === election.merkleRoot;
    $("#root-result").replaceChildren(
      el("span", {
        className: matches ? "tag tag-ok" : "tag tag-bad",
        textContent: matches ? "Matches the contract" : "Does not match the contract",
      }),
      ` ${shortField(tree.root.toString())}, from ${leaves.length} ${leaves.length === 1 ? "leaf" : "leaves"} in ${elapsed} ms`,
    );
  }

  async function refresh() {
    const state = await api("/api/election");
    election = state.election;
    const blocked = UI.renderNotice(state);
    UI.renderElectionHead(election);
    $("#record").hidden = blocked;
    if (blocked) return;
    record = await api("/api/election/record");
    render();
  }

  $("#check-root").onclick = checkRoot;
  refresh().catch((error) => UI.toast(UI.readableError(error), "error"));
  setInterval(() => {
    if (!document.hidden) refresh().catch(() => {});
  }, 5000);
})();
