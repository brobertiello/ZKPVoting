"use strict";

/* The voter's page: register during phase 1, prove and cast during phase 2. */

(() => {
  const { $, el, api, toast, hex, short, shortField } = UI;
  const POLL_MS = 4000;
  const STEPS = ["roll", "tree", "prove", "verify", "relay"];

  let election = null;
  let shownPhase = null;
  let roll = [];                 // commitments on the voter roll, as decimal strings
  let ballots = new Map();       // nullifier -> ballot, from the public record
  let seenVotes = -1;
  let casting = false;
  let lastRender = null;         // what the page was last drawn from; see render()
  let shownKey = null;           // commitment of the key the ballot is showing
  let pendingKey = null;         // a key to select on the next render

  // --- data ----------------------------------------------------------------

  async function refresh() {
    const state = await api("/api/election");
    const replaced = state.election?.address !== election?.address;
    election = state.election;
    const blocked = UI.renderNotice(state);
    UI.renderElectionHead(election);
    $("#columns").hidden = blocked;
    if (blocked) return;

    // A new election was deployed while this page was open: forget the old one.
    if (replaced) {
      shownPhase = null;
      roll = [];
      ballots = new Map();
      seenVotes = -1;
      shownKey = null;
      lastRender = null;
      $("#proof-panel").hidden = true;
    }

    if (election.phase !== shownPhase) {
      shownPhase = election.phase;
      for (const phase of ["registration", "voting", "ended"]) {
        $(`#view-${phase}`).hidden = phase !== election.phase;
      }
      // The wallet's only job is to register; after that a ballot needs no address.
      Wallet.setVisible(election.phase === "registration");
      if (election.phase !== "registration") {
        roll = (await api("/api/election/commitments")).commitments;
      }
      if (election.phase === "voting") buildChoices();
    }

    if (election.phase !== "registration" && election.totalVotes !== seenVotes) {
      const record = await api("/api/election/record");
      ballots = new Map(record.votes.map((vote) => [vote.nullifierHash, vote]));
      seenVotes = election.totalVotes;
    }

    await render();
  }

  /*
   * Draw the page. Everything it depends on is fetched first and compared with
   * the last draw, so the poll leaves the DOM alone when nothing changed: focus,
   * an open menu and a revealed key all survive it.
   */
  async function render() {
    if (!election || casting) return;
    const wallet = Wallet.get();
    let status = null;
    if (election.phase === "registration" && wallet) {
      status = await api(`/api/election/voters/${wallet.address}`);
      roll = (await api("/api/election/commitments")).commitments;
    }

    const inputs = JSON.stringify([election, wallet?.address ?? null, status, roll, Keys.list(election)]);
    if (inputs === lastRender && !pendingKey) return;
    lastRender = inputs;

    renderTallies();
    if (election.phase === "registration") renderRegistration(wallet, status);
    if (election.phase === "voting") renderVoting();
    renderDisclosure(wallet);
  }

  const rerender = () => {
    lastRender = null;
    return render();
  };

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

  /* "Account 2 0x7099…79C8" for a local test account, the bare address otherwise. */
  function walletNode(address) {
    const name = Wallet.nameOf(address);
    return el("span", {}, name ? `${name} ` : "", UI.mono(address));
  }

  // --- registration ----------------------------------------------------------

  function setTask(id, state) {
    $(id).dataset.state = state;
  }

  /* A value that stays in the browser, drawn as a redaction bar. */
  function redactionBar() {
    return el("span", { className: "redacted" },
      el("span", { className: "visually-hidden", textContent: "Hidden. Kept in this browser." }));
  }

  /* The voting key behind a redaction bar, with a control to show it. */
  function secretNode(secret) {
    const bar = redactionBar();
    const value = el("span", { className: "mono", textContent: hex(secret), hidden: true });
    const toggle = el("button", {
      type: "button", className: "reveal", textContent: "Show",
      attrs: { "aria-label": "Show voting key" },
    });
    toggle.onclick = () => {
      value.hidden = !value.hidden;
      bar.hidden = !value.hidden;
      toggle.textContent = value.hidden ? "Show" : "Hide";
      toggle.setAttribute("aria-label", value.hidden ? "Show voting key" : "Hide voting key");
    };
    return el("span", {}, bar, value, toggle);
  }

  function renderRegistration(wallet, status) {
    const walletLine = $("#wallet-line");
    const createButton = $("#create-key");
    const registerButton = $("#register");
    const registerLine = $("#register-line");

    $("#key-details").hidden = true;
    $("#download-key").hidden = true;
    $("#next-registrant").hidden = true;
    createButton.hidden = false;
    createButton.disabled = true;
    registerButton.hidden = false;
    registerButton.disabled = true;
    registerLine.textContent =
      "One transaction from your wallet. This is the only time your address touches the election.";

    if (!wallet) {
      walletLine.textContent = "Use the Connect wallet button at the top of the page.";
      setTask("#task-wallet", "current");
      setTask("#task-key", "todo");
      setTask("#task-register", "todo");
      return;
    }

    if (!status.eligible) {
      walletLine.replaceChildren(
        walletNode(wallet.address),
        " is not on the list of eligible voters. The election office adds addresses from the Admin page.");
      setTask("#task-wallet", "current");
      setTask("#task-key", "todo");
      setTask("#task-register", "todo");
      return;
    }
    walletLine.replaceChildren(walletNode(wallet.address), " is eligible to register.");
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

    if (!status.registered) {
      setTask("#task-register", "current");
      registerButton.disabled = false;
    } else if (roll.includes(key.commitment)) {
      setTask("#task-register", "done");
      registerButton.hidden = true;
      registerLine.textContent =
        "Registered. Your commitment is on the voter roll. Come back to this browser when voting opens, or bring the key file.";
      $("#next-registrant").hidden = !App.localChain;
    } else {
      // The wallet's one registration was made with some other key.
      setTask("#task-register", "current");
      registerButton.hidden = true;
      registerLine.textContent =
        "This wallet registered with a different key from the one held here, so this key cannot vote. Import the key file it registered with.";
    }
  }

  async function createKey() {
    const wallet = Wallet.get();
    if (!wallet) return;
    Keys.create(election, wallet.address);
    await rerender();
  }

  async function register() {
    const wallet = Wallet.get();
    const key = Keys.forWallet(election, wallet.address);
    const contract = new ethers.Contract(election.address, App.electionAbi, wallet.signer);
    const tx = await contract.register(BigInt(key.commitment));
    await tx.wait();
    toast("Commitment added to the voter roll.", "success");
  }

  // --- voting ----------------------------------------------------------------

  function buildChoices() {
    shownKey = null;
    $("#choices").replaceChildren(
      ...election.candidates.map((candidate) =>
        el("label", {},
          el("input", { type: "radio", name: "vote", value: String(candidate.id) }),
          el("span", { className: "oval" }),
          el("span", { textContent: candidate.name }))),
    );
  }

  /* Fill in one oval, or none. The form is the only record of the choice. */
  function setChoice(vote) {
    document.querySelectorAll("#choices input").forEach((input) => {
      input.checked = vote !== null && Number(input.value) === vote;
    });
  }

  const nullifierFor = (key) =>
    ZK.nullifierOf(BigInt(key.secret), BigInt(election.electionId)).toString();

  function keyState(key) {
    if (!roll.includes(key.commitment)) return "unregistered";
    return ballots.has(nullifierFor(key)) ? "voted" : "ready";
  }

  function keyLabel(key) {
    const keyText = `key ${short(hex(key.commitment), 6, 4)}`;
    if (!key.wallet) return `Imported ${keyText}`;
    const name = Wallet.nameOf(key.wallet);
    return `${name ? `${name} (${short(key.wallet)})` : short(key.wallet)}, ${keyText}`;
  }

  function currentKey() {
    const commitment = $("#key-select").value;
    return Keys.list(election).find((key) => key.commitment === commitment);
  }

  /* What to show on the stub: the saved receipt if this browser cast the ballot,
     otherwise the same facts read back from the public record. */
  function receiptFor(key) {
    const ballot = ballots.get(nullifierFor(key));
    if (!ballot) return null;
    if (key.receipt?.nullifierHash === ballot.nullifierHash) return key.receipt;
    return {
      candidate: election.candidates[ballot.vote]?.name ?? `#${ballot.vote}`,
      nullifierHash: ballot.nullifierHash,
      txHash: ballot.txHash,
      blockNumber: ballot.blockNumber,
      relayer: ballot.sender,
    };
  }

  function renderVoting() {
    const keys = Keys.list(election);
    const select = $("#key-select");
    const note = $("#key-note");
    const previous = pendingKey || select.value;
    pendingKey = null;

    const suffixes = { ready: "", voted: " (voted)", unregistered: " (not on the roll)" };
    select.replaceChildren(
      ...keys.map((key) => el("option", {
        value: key.commitment,
        textContent: keyLabel(key) + suffixes[keyState(key)],
      })),
    );

    // Keep the voter's choice of key; otherwise prefer one that can still vote.
    const preferred =
      keys.find((key) => key.commitment === previous) ||
      keys.find((key) => keyState(key) === "ready") ||
      keys[0];
    if (preferred) select.value = preferred.commitment;

    const key = currentKey();
    const state = key ? keyState(key) : "missing";
    const receipt = state === "voted" ? receiptFor(key) : null;
    const waiting = keys.filter((other) => keyState(other) === "ready").length;

    // A different key is a different voter, so their ballot starts blank.
    if ((key?.commitment ?? null) !== shownKey) {
      shownKey = key?.commitment ?? null;
      setChoice(null);
      $("#proof-panel").hidden = true;
    }
    if (state === "voted") setChoice(ballots.get(nullifierFor(key)).vote);

    const messages = {
      missing: "This browser holds no voting key for this election. Import the key file you saved when you registered.",
      unregistered: "This key was never added to the voter roll, so no valid proof can be made with it.",
      voted: "This key's ballot is counted, and the receipt is below. The contract would reject a second one, because the nullifier would repeat.",
    };
    note.hidden = state === "ready";
    note.className = state === "voted" ? "note note-ok" : "note";
    note.textContent = messages[state] || "";
    select.hidden = keys.length === 0;
    $("#cast-row").hidden = state === "voted";
    $("#cast").disabled = state !== "ready";
    $("#next-row").hidden = state !== "voted" || waiting === 0;
    $("#next-line").textContent =
      `${waiting} other ${waiting === 1 ? "key in this browser has" : "keys in this browser have"} not voted yet.`;
    document.querySelectorAll("#choices input").forEach((input) => {
      input.disabled = state !== "ready";
    });

    renderReceipt(receipt);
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
      ...(receipt.gasUsed
        ? row("Gas used", `${receipt.gasUsed.toLocaleString()}, paid by the relayer`)
        : []),
      ...row("Sent from", el("span", {}, UI.mono(receipt.relayer), " (the relayer's address, not yours)")),
    );
    $("#receipt-link").href = `/record#${receipt.nullifierHash}`;
  }

  /* Move on to the next registered voter held by this browser. */
  function nextVoter() {
    const next = Keys.list(election).find((key) => keyState(key) === "ready");
    if (!next) return;
    pendingKey = next.commitment;
    render().then(() => $("#choices input")?.focus());
  }

  /* Drive one line of the proof log: spinner while running, time when done. */
  async function step(name, work) {
    const item = $(`#prooflog [data-step=${name}]`);
    const label = item.firstElementChild.firstChild.textContent;
    item.dataset.state = "active";
    $("#proof-status").textContent = `Step ${STEPS.indexOf(name) + 1} of ${STEPS.length}: ${label}`;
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
      $("#proof-status").textContent = `Failed at step ${STEPS.indexOf(name) + 1}: ${label}`;
      throw error;
    }
  }

  async function cast(event) {
    event.preventDefault();
    const key = currentKey();
    if (!key) return;
    // Read the ballot as it is marked now, not as it was when something else was selected.
    const marked = $("#choices input:checked");
    if (!marked) {
      toast("Fill in the oval next to a candidate first.");
      return;
    }
    const vote = Number(marked.value);
    const candidate = election.candidates[vote].name;

    casting = true;
    let recorded = false;
    $("#cast").disabled = true;
    $("#proof-panel").hidden = false;
    $("#proof-title").textContent = "What your browser is doing";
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
        return "The rebuilt root matches the contract's";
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
      recorded = true;
      $("#proof-title").textContent = "What your browser did";
      $("#proof-status").textContent = "Ballot recorded.";
      toast("Ballot recorded.", "success");
    } catch (error) {
      toast(UI.readableError(error), "error");
    } finally {
      casting = false;
      lastRender = null;
      await refresh().catch(() => {});
    }

    if (recorded) {
      const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
      $("#receipt").scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "nearest" });
    }
  }

  // --- disclosure panel ------------------------------------------------------

  /* One line of the panel. `content` is null (nothing yet), "secret" (a
     redaction bar), or the nodes to show. */
  function disclosureItem(label, content, pending = "Nothing yet") {
    let node;
    if (content === null) {
      node = el("span", { className: "value pending", textContent: pending });
    } else if (content === "secret") {
      node = el("span", { className: "value" }, redactionBar());
    } else {
      node = el("span", { className: "value" }, ...content);
    }
    return el("li", {}, el("span", { textContent: label }), node);
  }

  function renderDisclosure(wallet) {
    let key;
    if (election.phase === "registration") {
      key = wallet ? Keys.forWallet(election, wallet.address) : null;
    } else if (election.phase === "voting") {
      key = currentKey();
    } else {
      // After the close there is no key picker: show a key that voted, if any.
      const keys = Keys.list(election);
      key = keys.find((candidate) => ballots.has(nullifierFor(candidate))) || keys[0];
    }
    const registered = Boolean(key) && roll.includes(key.commitment);
    const ballot = key ? ballots.get(nullifierFor(key)) : null;

    $("#private-list").replaceChildren(
      disclosureItem("Your voting key", key ? "secret" : null, "Not created yet"),
      disclosureItem(
        "The link between your registration and your ballot",
        registered ? "secret" : null,
        "Not registered yet"),
    );
    $("#roll-list").replaceChildren(
      disclosureItem(
        "Your wallet address next to your commitment",
        registered
          ? [key.wallet ? walletNode(key.wallet) : "A wallet", " with ",
             UI.mono(hex(key.commitment), shortField(key.commitment))]
          : null),
    );
    $("#box-list").replaceChildren(
      disclosureItem(
        "Your choice next to a nullifier: a one-time marker made from your key, which voting twice would repeat",
        ballot
          ? [election.candidates[ballot.vote]?.name ?? `#${ballot.vote}`, " with ",
             UI.mono(hex(ballot.nullifierHash), shortField(ballot.nullifierHash))]
          : null),
      disclosureItem(
        "The proof",
        ballot ? ["256 bytes that reveal nothing beyond being valid"] : null),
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
        const { key, added } = Keys.importFile(election, await file.text());
        const wallet = Wallet.get();
        if (election.phase === "voting") {
          pendingKey = key.commitment;
          toast(added ? "Key imported and selected." : "This browser already held that key. It is now selected.", "success");
        } else if (key.wallet && key.wallet.toLowerCase() !== wallet?.address.toLowerCase()) {
          toast(`Key imported for ${short(key.wallet)}. Connect that wallet to use it.`, "success");
        } else {
          toast(added ? "Key imported." : "This browser already holds that key.", "success");
        }
        await rerender();
      } catch (error) {
        toast(UI.readableError(error), "error");
      }
    };
    input.click();
  }

  async function start() {
    $("#create-key").onclick = (event) => UI.run(event.currentTarget, createKey);
    $("#register").onclick = async (event) => {
      await UI.run(event.currentTarget, register, "Waiting for the transaction");
      await refresh().catch(() => {});
    };
    $("#download-key").onclick = () => {
      const key = Keys.forWallet(election, Wallet.get().address);
      if (key) Keys.download(election, key);
    };
    document.querySelectorAll("[data-import]").forEach((button) => {
      button.onclick = importKey;
    });
    $("#ballot-form").onsubmit = cast;
    $("#next-voter").onclick = nextVoter;
    $("#key-select").onchange = () => rerender();
    Wallet.onChange(() => rerender().catch(() => {}));

    await refresh().catch((error) => toast(UI.readableError(error), "error"));
    await Wallet.init();
    await rerender().catch(() => {}); // the account names are known now
    setInterval(() => {
      if (!document.hidden && !casting) refresh().catch(() => {});
    }, POLL_MS);
  }

  start();
})();
