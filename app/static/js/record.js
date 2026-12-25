"use strict";

/* The public record: the voter roll and the ballot box, as the chain shows them. */

(() => {
  const { $, el, api, hex, short, shortField } = UI;

  let election = null;
  let record = null;
  let lastRender = null;
  let scrolled = false; // jump to the receipt's ballot once, not on every refresh

  function emptyRow(columns, text) {
    return el("tr", {}, el("td", { className: "muted wrap-ok", colSpan: columns, textContent: text }));
  }

  function render() {
    const eligible = record.eligible.length;
    $("#roll-summary").textContent =
      `${record.registrations.length} of ${eligible} eligible ${eligible === 1 ? "address" : "addresses"} registered. ` +
      "A commitment is a hash of a voting key, tied to an address but not to a ballot.";
    const highlighted = location.hash.slice(1);
    const mine = record.votes.some((entry) => entry.nullifierHash === highlighted);
    $("#box-summary").textContent =
      `${UI.plural(record.votes.length, "ballot")} accepted. ` +
      "Each carries a nullifier instead of a voter." +
      (mine ? " The highlighted row is the one from your receipt; only this browser knows it is yours." : "");

    $("#roll-rows").replaceChildren(
      ...(record.registrations.length
        ? record.registrations.map((entry) => el("tr", {},
            el("td", { className: "num", textContent: entry.leafIndex }),
            el("td", {}, UI.mono(entry.voter, short(entry.voter))),
            el("td", {}, UI.mono(hex(entry.commitment), shortField(entry.commitment))),
            el("td", { className: "num", textContent: entry.blockNumber })))
        : [emptyRow(4, "Nobody has registered yet.")]),
    );

    $("#box-rows").replaceChildren(
      ...(record.votes.length
        ? record.votes.map((entry) => {
            const yours = entry.nullifierHash === highlighted;
            const row = el("tr", { className: yours ? "is-yours" : "" },
              el("td", {},
                UI.mono(hex(entry.nullifierHash), shortField(entry.nullifierHash)),
                yours ? el("span", { className: "visually-hidden", textContent: " (your ballot)" }) : null),
              el("td", { textContent: election.candidates[entry.vote]?.name ?? `#${entry.vote}` }),
              el("td", {}, UI.mono(entry.sender, short(entry.sender))),
              el("td", { className: "num", textContent: entry.blockNumber }));
            return row;
          })
        : [emptyRow(4, election.phase === "registration"
            ? "Voting has not opened."
            : "No ballots have been cast yet.")]),
    );

    const row = $("#box-rows .is-yours");
    if (row && !scrolled) {
      scrolled = true;
      row.scrollIntoView({ block: "center" });
    }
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
      " ",
      UI.mono(hex(tree.root.toString()), shortField(tree.root.toString())),
      `, from ${leaves.length} ${leaves.length === 1 ? "leaf" : "leaves"} in ${elapsed} ms`,
    );
  }

  async function refresh() {
    const state = await api("/api/election");
    election = state.election;
    const blocked = UI.renderNotice(state);
    UI.renderElectionHead(election);
    $("#record").hidden = blocked;
    if (blocked) return;
    const next = await api("/api/election/record");
    const inputs = JSON.stringify([election, next]);
    if (inputs === lastRender) return;
    lastRender = inputs;
    record = next;
    render();
  }

  $("#check-root").onclick = checkRoot;
  refresh().catch((error) => UI.toast(UI.readableError(error), "error"));
  setInterval(() => {
    if (!document.hidden) refresh().catch(() => {});
  }, 5000);
})();
