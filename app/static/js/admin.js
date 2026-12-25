"use strict";

/* The election office: set up an election, manage the roll, move between phases. */

(() => {
  const { $, el, api, toast, hex, short, shortField } = UI;

  let election = null;
  let overview = { operator: null, archive: [], nodeAccounts: [] };

  const PHASE_COPY = {
    registration: {
      title: "Registration is open",
      text: "Eligible voters are adding commitments to the roll. Opening voting closes registration for good and freezes the roll's Merkle root, which every ballot's proof is then checked against.",
      action: "Close registration and open voting",
      endpoint: "/api/admin/start",
      done: "Voting is open.",
    },
    voting: {
      title: "Voting is open",
      text: "Ballots are arriving through the relayer. Closing the election stops the contract from accepting more and makes the tally final.",
      action: "Close the election",
      endpoint: "/api/admin/end",
      done: "Election closed. The result is saved under past elections.",
    },
  };

  const parseLines = (text) => text.split(/[\s,]+/).filter(Boolean);

  // --- create form -----------------------------------------------------------

  function addCandidateRow(value = "") {
    const input = el("input", {
      className: "input", value, maxLength: 80,
      attrs: { "aria-label": "Candidate name" },
    });
    const remove = el("button", {
      type: "button", className: "btn btn-quiet btn-small", textContent: "Remove",
    });
    const row = el("li", {}, input, remove);
    remove.onclick = () => {
      if ($("#candidate-rows").children.length > 2) row.remove();
      else toast("An election needs at least two candidates.");
    };
    $("#candidate-rows").append(row);
    return input;
  }

  async function createElection(event) {
    event.preventDefault();
    const button = $("#deploy");
    await UI.run(button, async () => {
      button.textContent = "Deploying contracts";
      await api("/api/admin/election", {
        method: "POST",
        body: {
          title: $("#title").value,
          candidates: Array.from($("#candidate-rows").querySelectorAll("input"), (i) => i.value),
          voters: parseLines($("#voters").value),
        },
      });
      toast("Election deployed. Registration is open.", "success");
      $("#create-form").reset();
      await refresh();
    });
  }

  // --- election in progress --------------------------------------------------

  async function advance(event) {
    const copy = PHASE_COPY[election.phase];
    await UI.run(event.currentTarget, async () => {
      await api(copy.endpoint, { method: "POST" });
      toast(copy.done, "success");
      await refresh();
    });
  }

  async function addVoters(event) {
    event.preventDefault();
    const button = event.submitter;
    await UI.run(button, async () => {
      const { added } = await api("/api/admin/voters", {
        method: "POST",
        body: { voters: parseLines($("#more-voters").value) },
      });
      toast(`${added.length} ${added.length === 1 ? "address" : "addresses"} added to the roll.`, "success");
      $("#more-voters").value = "";
      await refresh();
    });
  }

  function renderRoll(record) {
    const registered = new Map(record.registrations.map((entry) => [entry.voter, entry]));
    const eligible = [...new Set(record.eligible)];
    $("#roll-summary").textContent =
      `${registered.size} of ${eligible.length} eligible ${eligible.length === 1 ? "address has" : "addresses have"} registered.`;
    $("#roll-rows").replaceChildren(
      ...(eligible.length
        ? eligible.map((address) => {
            const entry = registered.get(address);
            return el("tr", {},
              el("td", {}, UI.mono(address, short(address, 10, 8))),
              el("td", {}, el("span", {
                className: entry ? "tag tag-ok" : "tag tag-plain",
                textContent: entry ? "Registered" : "Not yet registered",
              })),
              el("td", {}, entry
                ? UI.mono(hex(entry.commitment), shortField(entry.commitment))
                : el("span", { className: "muted", textContent: "None" })));
          })
        : [el("tr", {}, el("td", {
            className: "muted wrap-ok", colSpan: 3,
            textContent: "No eligible voters yet. Add addresses below.",
          }))]),
    );
  }

  function renderArchive() {
    $("#archive").hidden = overview.archive.length === 0;
    $("#archive-items").replaceChildren(
      ...overview.archive.map((item) => {
        const remove = el("button", {
          type: "button", className: "btn btn-danger btn-small", textContent: "Delete",
        });
        remove.onclick = () => UI.run(remove, async () => {
          await api(`/api/admin/archive/${item.id}`, { method: "DELETE" });
          await refresh();
        });
        const tally = el("ul", { className: "tally" });
        UI.renderTally(tally, {
          phase: "ended",
          totalVotes: item.results.totalVotes,
          candidates: item.results.candidates,
        });
        return el("div", { className: "sheet-body archive-item" },
          el("header", {},
            el("div", {},
              el("h3", { textContent: item.title }),
              el("p", {
                className: "small muted",
                textContent: `Closed ${new Date(item.ended_at).toLocaleDateString(undefined, { dateStyle: "medium" })}, ` +
                  `${item.results.totalVotes} of ${item.results.registered} voted`,
              })),
            remove),
          tally);
      }),
    );
  }

  // --- page ------------------------------------------------------------------

  async function refresh() {
    const state = await api("/api/election");
    election = state.election;

    // Unlike the voter pages, "no election" is not a dead end here: show the form.
    const offline = !state.node.connected;
    if (offline) UI.renderNotice(state);
    else $("#notice").hidden = true;
    UI.renderElectionHead(election);
    $("#columns").hidden = offline;
    if (offline) return;

    overview = await api("/api/admin/overview");
    $("#operator").textContent = overview.operator || "No operator key configured";
    document.querySelectorAll("[data-fill-accounts]").forEach((button) => {
      button.hidden = overview.nodeAccounts.length === 0;
    });
    renderArchive();

    const inProgress = election && election.phase !== "ended";
    $("#create").hidden = Boolean(inProgress);
    $("#phase-control").hidden = !inProgress;
    $("#roll").hidden = !election;
    $("#tally-sheet").hidden = !election || election.phase === "registration";

    if (!election) return;

    if (inProgress) {
      const copy = PHASE_COPY[election.phase];
      $("#phase-title").textContent = copy.title;
      $("#phase-text").textContent = copy.text;
      const button = $("#advance");
      button.textContent = copy.action;
      button.disabled = election.phase === "registration" && election.registered === 0;
      button.title = button.disabled ? "At least one voter must register first" : "";
    }

    if (election.phase !== "registration") {
      UI.renderTally($("#tally"), election);
      $("#tally-summary").textContent =
        `${election.totalVotes} of ${UI.plural(election.registered, "registered voter")} ` +
        `${election.phase === "ended" ? "voted. This result is final." : "have voted so far."}`;
    }

    $("#add-voters-form").hidden = election.phase !== "registration";
    renderRoll(await api("/api/election/record"));
  }

  function start() {
    ["", ""].forEach(() => addCandidateRow());
    $("#add-candidate").onclick = () => addCandidateRow().focus();
    $("#create-form").onsubmit = createElection;
    $("#advance").onclick = advance;
    $("#add-voters-form").onsubmit = addVoters;
    document.querySelectorAll("[data-fill-accounts]").forEach((button) => {
      button.onclick = () => {
        // Skip the operator's own account: it runs the election rather than voting in it.
        const accounts = overview.nodeAccounts.filter((a) => a !== overview.operator).slice(0, 5);
        $(`#${button.dataset.fillAccounts}`).value = accounts.join("\n");
      };
    });

    refresh().catch((error) => toast(UI.readableError(error), "error"));
    setInterval(() => {
      // Don't refresh under someone typing into a form.
      const typing = ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName);
      if (!document.hidden && !typing) refresh().catch(() => {});
    }, 5000);
  }

  start();
})();
