"use strict";

/* The voter's page: register during phase 1, prove and cast during phase 2. */

(() => {
  const { $, el, api, toast, hex, short, shortField } = UI;
  const POLL_MS = 4000;

  let election = null;
  let shownPhase = null;
  let roll = [];                 // commitments on the voter roll, as decimal strings
  let usedNullifiers = new Set();
  let seenVotes = -1;
  let selectedVote = null;
  let casting = false;
  let walletRegistered = false;  // whether the connected wallet is on the roll (phase 1)

  // --- data ----------------------------------------------------------------

  async function refresh() {
    const state = await api("/api/election");
    election = state.election;
    const blocked = UI.renderNotice(state);
    UI.renderElectionHead(election);
    $("#columns").hidden = blocked;
    if (blocked) return;

    if (election.phase !== shownPhase) {
      shownPhase = election.phase;
      for (const phase of ["registration", "voting", "ended"]) {
        $(`#view-${phase}`).hidden = phase !== election.phase;
      }
      if (election.phase !== "registration") {
        roll = (await api("/api/election/commitments")).commitments;
      }
      if (election.phase === "voting") buildChoices();
    }

    if (election.phase !== "registration" && election.totalVotes !== seenVotes) {
      const record = await api("/api/election/record");
      usedNullifiers = new Set(record.votes.map((vote) => vote.nullifierHash));
      seenVotes = election.totalVotes;
    }

    await render();
  }

  async function render() {
    if (!election || casting) return;
    renderTallies();
    if (election.phase === "registration") await renderRegistration();
    if (election.phase === "voting") renderVoting();
    renderDisclosure();
  }

  function renderTallies() {
    const live = election.phase === "voting";
    $("#tally-sheet").hidden = !live;
    if (live) UI.renderTally($("#tally"), election);
    if (election.phase === "ended") {
      UI.renderTally($("#final-tally"), election);
      $("#turnout").textContent =
        `${election.totalVotes} of ${UI.plural(election.registered, "registered voter")} cast a ballot.`;
    }
  }

  // --- registration ----------------------------------------------------------

  function setTask(id, state) {
    $(id).dataset.state = state;
  }

  /* A secret drawn as a redaction bar, with a control to show it. */
  function secretNode(secret) {
    const bar = el("span", { className: "redacted", attrs: { "aria-label": "hidden" } });
    const value = el("span", { className: "mono", textContent: hex(secret), hidden: true });
    const toggle = el("button", { type: "button", className: "reveal", textContent: "Show" });
    toggle.onclick = () => {
      value.hidden = !value.hidden;
      bar.hidden = !value.hidden;
      toggle.textContent = value.hidden ? "Show" : "Hide";
    };
    return el("span", {}, bar, value, toggle);
  }

  async function renderRegistration() {
    const wallet = Wallet.get();
    const walletLine = $("#wallet-line");
    const createButton = $("#create-key");
    const registerButton = $("#register");
    const registerLine = $("#register-line");

    $("#key-details").hidden = true;
    $("#download-key").hidden = true;
    createButton.hidden = false;
    createButton.disabled = true;
    registerButton.hidden = false;
    registerButton.disabled = true;
    registerLine.textContent =
      "One transaction from your wallet. This is the only time your address touches the election.";

    if (!wallet) {
      walletRegistered = false;
      walletLine.textContent = "Use the Connect wallet button at the top of the page.";
      setTask("#task-wallet", "current");
      setTask("#task-key", "todo");
      setTask("#task-register", "todo");
      return;
    }

    const status = await api(`/api/election/voters/${wallet.address}`);
    walletRegistered = status.registered;
    if (!status.eligible) {
      walletLine.replaceChildren(
        UI.mono(wallet.address),
        " is not on the list of eligible voters. The election office adds addresses from the Admin page.");
      setTask("#task-wallet", "current");
      setTask("#task-key", "todo");
      setTask("#task-register", "todo");
      return;
    }
    walletLine.replaceChildren(UI.mono(wallet.address), " is eligible to register.");
    setTask("#task-wallet", "done");

    const key = Keys.forWallet(election, wallet.address);
    if (!key) {
      setTask("#task-key", "current");
      setTask("#task-register", "todo");
      createButton.disabled = status.registered;
      if (status.registered) {
        registerLine.textContent =
          "This wallet has already registered, with a key this browser doesn't hold. Import that key file to vote from here.";
        registerButton.hidden = true;
      }
      return;
    }

    setTask("#task-key", "done");
    createButton.hidden = true;
    $("#key-details").hidden = false;
    $("#key-secret").replaceChildren(secretNode(key.secret));
    $("#key-commitment").textContent = hex(key.commitment);
    $("#download-key").hidden = false;

    if (status.registered) {
      setTask("#task-register", "done");
      registerButton.hidden = true;
      registerLine.textContent =
        "Registered. Your commitment is on the voter roll. Come back to this browser when voting opens, or keep the key file.";
    } else {
      setTask("#task-register", "current");
      registerButton.disabled = false;
    }
  }

  async function createKey() {
    const wallet = Wallet.get();
    if (!wallet) return;
    Keys.create(election, wallet.address);
    await render();
  }

  async function register(button) {
    const wallet = Wallet.get();
    const key = Keys.forWallet(election, wallet.address);
    button.textContent = "Waiting for the transaction";
    const contract = new ethers.Contract(election.address, App.electionAbi, wallet.signer);
    const tx = await contract.register(BigInt(key.commitment));
    await tx.wait();
    toast("Commitment added to the voter roll.", "success");
    await refresh();
  }

  // --- voting ----------------------------------------------------------------

  function buildChoices() {
    $("#contest-title").textContent = election.title;
    $("#choices").replaceChildren(
      ...election.candidates.map((candidate) => {
        const input = el("input", { type: "radio", name: "vote", value: String(candidate.id) });
        input.onchange = () => {
          selectedVote = candidate.id;
        };
        return el("label", {}, input, el("span", { className: "oval" }), el("span", { textContent: candidate.name }));
      }),
    );
  }

  const nullifierFor = (key) =>
    ZK.nullifierOf(BigInt(key.secret), BigInt(election.electionId)).toString();

  function keyState(key) {
    if (!roll.includes(key.commitment)) return "unregistered";
    return usedNullifiers.has(nullifierFor(key)) ? "voted" : "ready";
  }

  function currentKey() {
    const commitment = $("#key-select").value;
    return Keys.list(election).find((key) => key.commitment === commitment);
  }

  function renderVoting() {
    const keys = Keys.list(election);
    const select = $("#key-select");
    const note = $("#key-note");
    const previous = select.value;

    select.replaceChildren(
      ...keys.map((key) => {
        const state = keyState(key);
        const origin = key.wallet ? `registered from ${short(key.wallet)}` : "imported";
        const suffix = { ready: "", voted: " (already voted)", unregistered: " (not on the roll)" }[state];
        return el("option", {
          value: key.commitment,
          textContent: `${short(hex(key.commitment), 8, 6)}, ${origin}${suffix}`,
        });
      }),
    );

    // Keep the voter's choice of key; otherwise prefer one that can still vote.
    const wallet = Wallet.get();
    const preferred =
      keys.find((key) => key.commitment === previous) ||
      (wallet && Keys.forWallet(election, wallet.address)) ||
      keys.find((key) => keyState(key) === "ready") ||
      keys[0];
    if (preferred) select.value = preferred.commitment;

    const key = currentKey();
    const state = key ? keyState(key) : "missing";
    const messages = {
      missing: "This browser holds no voting key for this election. Import the key file you saved when you registered.",
      unregistered: "This key was never added to the voter roll, so no valid proof can be made with it.",
      voted: "This key has already voted. The contract would reject a second ballot because the nullifier repeats.",
    };
    note.hidden = state === "ready";
    note.textContent = messages[state] || "";
    $("#key-field").querySelector("select").hidden = keys.length === 0;
    $("#cast").disabled = state !== "ready";
    document.querySelectorAll("#choices input").forEach((input) => {
      input.disabled = state !== "ready";
    });

    renderReceipt(key?.receipt || null);
  }

  function renderReceipt(receipt) {
    const stub = $("#receipt");
    stub.hidden = !receipt;
    if (!receipt) return;
    const row = (term, node) => [el("dt", { textContent: term }), el("dd", {}, node)];
    $("#receipt-details").replaceChildren(
      ...row("Choice", receipt.candidate),
      ...row("Nullifier", UI.mono(hex(receipt.nullifierHash), hex(receipt.nullifierHash))),
      ...row("Transaction", UI.mono(receipt.txHash, receipt.txHash)),
      ...row("Block", String(receipt.blockNumber)),
      ...row("Gas used", `${receipt.gasUsed.toLocaleString()}, paid by the relayer`),
      ...row("Sent from", el("span", {}, UI.mono(receipt.relayer), " (the relayer's address, not yours)")),
    );
    $("#receipt-link").href = `/record#${receipt.nullifierHash}`;
  }

  /* Drive one line of the proof log: spinner while running, time when done. */
  async function step(name, work) {
    const item = $(`#prooflog [data-step=${name}]`);
    item.dataset.state = "active";
    const started = performance.now();
    try {
      const detail = await work();
      const elapsed = performance.now() - started;
      item.dataset.state = "done";
      $(".detail", item).textContent = detail || "";
      $(".time", item).textContent =
        elapsed >= 1000 ? `${(elapsed / 1000).toFixed(1)} s` : `${Math.round(elapsed)} ms`;
    } catch (error) {
      item.dataset.state = "failed";
      $(".detail", item).textContent = UI.readableError(error);
      throw error;
    }
  }

  async function cast(event) {
    event.preventDefault();
    const key = currentKey();
    if (!key) return;
    if (selectedVote === null) {
      toast("Fill in the oval next to a candidate first.");
      return;
    }
    const vote = selectedVote;
    const candidate = election.candidates[vote].name;

    casting = true;
    $("#cast").disabled = true;
    $("#proof-panel").hidden = false;
    document.querySelectorAll("#prooflog li").forEach((item) => {
      delete item.dataset.state;
      $(".detail", item).textContent = "";
      $(".time", item).textContent = "";
    });

    try {
      let leaves, tree, result, relayed;

      await step("roll", async () => {
        leaves = (await api("/api/election/commitments")).commitments;
        if (!leaves.includes(key.commitment)) throw new Error("This key is not on the voter roll.");
        return `${UI.plural(leaves.length, "commitment")}; yours is one of them`;
      });

      await step("tree", async () => {
        tree = ZK.buildTree(leaves.map(BigInt), election.treeDepth);
        if (tree.root.toString() !== election.merkleRoot) {
          throw new Error("The rebuilt root differs from the contract's root. Refusing to prove against it.");
        }
        return `Root ${shortField(tree.root.toString())} matches`;
      });

      await step("prove", async () => {
        result = await ZK.prove({
          secret: BigInt(key.secret),
          electionId: BigInt(election.electionId),
          vote,
          tree,
          leafIndex: leaves.indexOf(key.commitment),
        });
        return "Groth16, 256 bytes. Proves membership of the roll without saying which member.";
      });

      await step("verify", async () => {
        if (!(await ZK.verify(result.proof, result.publicSignals))) {
          throw new Error("The proof did not verify locally.");
        }
        return "Valid against the circuit's verification key";
      });

      await step("relay", async () => {
        relayed = await api("/api/relay", {
          method: "POST",
          body: { vote, nullifierHash: result.nullifierHash, proof: ZK.toCalldata(result.proof) },
        });
        return `Accepted in block ${relayed.blockNumber}`;
      });

      Keys.update(election, key.commitment, {
        receipt: { ...relayed, vote, candidate, nullifierHash: result.nullifierHash },
      });
      toast("Ballot recorded.", "success");
    } catch (error) {
      toast(UI.readableError(error), "error");
    } finally {
      casting = false;
      await refresh().catch(() => {});
    }
  }

  // --- disclosure panel ------------------------------------------------------

  function disclosureItem(label, value, { secret = false, plain = false, pending = "Nothing yet" } = {}) {
    let node;
    if (value === null) {
      node = el("span", { className: "value pending", textContent: pending });
    } else if (secret) {
      node = el("span", { className: "value" }, el("span", { className: "redacted" }));
    } else {
      node = el("span", { className: plain ? "value plain" : "value", textContent: value });
    }
    return el("li", {}, el("span", { textContent: label }), node);
  }

  function renderDisclosure() {
    const wallet = Wallet.get();
    let key;
    if (election.phase === "registration") {
      key = wallet ? Keys.forWallet(election, wallet.address) : null;
    } else if (election.phase === "voting") {
      key = currentKey();
    } else {
      // After the close there is no key picker: show a key that voted, if any.
      const keys = Keys.list(election);
      key = keys.find((candidate) => candidate.receipt) || keys[0];
    }
    const registered = key &&
      (election.phase === "registration" ? walletRegistered : roll.includes(key.commitment));
    const receipt = key?.receipt;

    $("#private-list").replaceChildren(
      disclosureItem("Your voting key", key ? "" : null, { secret: true, pending: "Not created yet" }),
      disclosureItem(
        "Which entry on the voter roll is yours, when you vote",
        key && registered ? "" : null,
        { secret: true, pending: "Not registered yet" }),
    );
    $("#public-list").replaceChildren(
      disclosureItem(
        "At registration: your wallet address next to your commitment",
        registered ? `${key.wallet ? short(key.wallet) : "Wallet"} with ${shortField(key.commitment)}` : null),
      disclosureItem(
        "At voting: your choice next to a nullifier",
        receipt ? `${receipt.candidate} with ${shortField(receipt.nullifierHash)}` : null),
      disclosureItem(
        "At voting: the proof",
        receipt ? "256 bytes that reveal nothing beyond being valid" : null,
        { plain: true }),
    );
  }

  // --- wiring ----------------------------------------------------------------

  function importKey() {
    const input = $("#key-file");
    input.onchange = async () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      try {
        Keys.importFile(election, await file.text());
        toast("Key imported.", "success");
        await render();
      } catch {
        toast("That file is not a voting key.", "error");
      }
    };
    input.click();
  }

  async function start() {
    $("#create-key").onclick = (event) => UI.run(event.currentTarget, createKey);
    $("#register").onclick = (event) => {
      const button = event.currentTarget;
      UI.run(button, () => register(button));
    };
    $("#download-key").onclick = () => {
      const key = Keys.forWallet(election, Wallet.get().address);
      if (key) Keys.download(election, key);
    };
    document.querySelectorAll("[data-import]").forEach((button) => {
      button.onclick = importKey;
    });
    $("#ballot-form").onsubmit = cast;
    $("#key-select").onchange = () => render();
    Wallet.onChange(() => render().catch(() => {}));

    await refresh().catch((error) => toast(UI.readableError(error), "error"));
    await Wallet.init();
    setInterval(() => {
      if (!document.hidden && !casting) refresh().catch(() => {});
    }, POLL_MS);
  }

  start();
})();
