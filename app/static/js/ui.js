"use strict";

/* Shared helpers for every page: API calls, formatting, toasts, election header. */

const App = window.APP_CONFIG;

const UI = (() => {
  const $ = (selector, root = document) => root.querySelector(selector);

  async function api(path, { method = "GET", body } = {}) {
    const response = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    let data;
    try {
      data = await response.json();
    } catch {
      data = { error: `Unexpected response from the server (${response.status})` };
    }
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  }

  /* Build a DOM element. `props` are assigned as properties, except `data` and `attrs`. */
  function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    const { data, attrs, ...rest } = props;
    Object.assign(node, rest);
    for (const [key, value] of Object.entries(data || {})) node.dataset[key] = value;
    for (const [key, value] of Object.entries(attrs || {})) node.setAttribute(key, value);
    node.append(...children.filter((child) => child !== null && child !== undefined));
    return node;
  }

  /* Field elements travel as decimal strings; show them as 32-byte hex. */
  const hex = (decimal) => "0x" + BigInt(decimal).toString(16).padStart(64, "0");

  const short = (value, lead = 6, tail = 4) =>
    value.length <= lead + tail + 1 ? value : `${value.slice(0, lead)}…${value.slice(-tail)}`;

  const shortField = (decimal) => short(hex(decimal), 10, 6);

  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

  /* A shortened value that carries the full value as a tooltip. */
  function mono(full, display = short(full)) {
    return el("span", { className: "mono", title: full, textContent: display });
  }

  /* A copy control: shows a shortened value, copies the full one when pressed. */
  function setCopyable(button, full, display, name) {
    button.textContent = display;
    button.title = full;
    button.setAttribute("aria-label", `Copy ${name}, ${full}`);
    button.onclick = async () => {
      try {
        await navigator.clipboard.writeText(full);
        toast(`Copied the ${name}.`);
      } catch {
        toast(full);
      }
    };
  }

  /* Errors stay until dismissed; everything else clears itself. */
  function toast(message, kind = "info") {
    const node = el("div", { className: "toast", data: { kind } }, el("span", { textContent: message }));
    if (kind === "error") {
      node.append(el("button", { type: "button", textContent: "Dismiss", onclick: () => node.remove() }));
    } else {
      setTimeout(() => node.remove(), 5000);
    }
    $(".toasts").append(node);
  }

  /* Ask before a step that cannot be undone. Resolves true only on the action button. */
  function confirm({ title, text, action, danger = false }) {
    return new Promise((resolve) => {
      const dialog = el("dialog", { className: "dialog" },
        el("h2", { textContent: title }),
        el("p", { textContent: text }),
        el("form", { method: "dialog", className: "btn-row" },
          el("button", { className: "btn btn-quiet", value: "cancel", textContent: "Cancel" }),
          el("button", { className: danger ? "btn btn-danger" : "btn", value: "ok", textContent: action })));
      dialog.addEventListener("close", () => {
        dialog.remove();
        resolve(dialog.returnValue === "ok");
      });
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  /*
   * Run an async action from a button: disable it meanwhile and surface failures
   * as a toast. The label is only touched when a busy label is given, and only
   * restored if nothing else changed it, so a re-render during the action wins.
   */
  async function run(button, action, busyLabel) {
    const label = button.textContent;
    if (busyLabel) button.textContent = busyLabel;
    button.disabled = true;
    try {
      return await action();
    } catch (error) {
      toast(readableError(error), "error");
      return undefined;
    } finally {
      button.disabled = false;
      if (busyLabel && button.textContent === busyLabel) button.textContent = label;
    }
  }

  /* Wallets and ethers wrap revert reasons in several layers; dig out the useful part. */
  function readableError(error) {
    if (error?.code === "ACTION_REJECTED" || error?.code === 4001) {
      return "The wallet request was rejected.";
    }
    return (
      error?.reason ||
      error?.revert?.args?.[0] ||
      error?.info?.error?.message ||
      error?.shortMessage ||
      error?.message ||
      String(error)
    );
  }

  const PHASE_ORDER = ["registration", "voting", "ended"];

  function renderElectionHead(election) {
    const head = $("#election-head");
    if (!head) return;
    head.hidden = !election;
    if (!election) return;

    $("[data-el=title]", head).textContent = election.title;
    setCopyable($("[data-el=address]", head),
      election.address, short(election.address, 8, 6), "contract address");
    $("[data-el=registered]", head).textContent = election.registered;
    $("[data-el=votes]", head).textContent = election.totalVotes;
    setCopyable($("[data-el=root]", head),
      hex(election.merkleRoot), shortField(election.merkleRoot), "voter roll root");

    const current = PHASE_ORDER.indexOf(election.phase);
    head.querySelectorAll(".phases li").forEach((item, index) => {
      const closed = election.phase === "ended";
      item.dataset.state = index < current || (closed && index === current)
        ? "done"
        : index === current ? "current" : "todo";
      if (index === current) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    });
  }

  /* Shown in place of the page when there is no chain or no election to show. */
  function renderNotice(state) {
    const notice = $("#notice");
    if (!notice) return false;

    // The page was served while the chain was down, so it has no chain ID or
    // wallet control. Now that the chain answers, start again from a full load.
    if (state.node.connected && App.chainId === null) {
      location.reload();
      return true;
    }

    const kind = !state.node.connected ? "offline" : !state.election ? "empty" : null;
    notice.hidden = !kind;
    if (!kind) {
      delete notice.dataset.kind;
      return false;
    }
    if (notice.dataset.kind === kind) return true; // already showing; leave focus alone
    notice.dataset.kind = kind;

    if (kind === "offline") {
      notice.replaceChildren(
        el("h1", { textContent: "The chain isn't reachable" }),
        el("p", {},
          `Nothing answered at ${state.node.rpcUrl}. Start the local chain with `,
          el("code", { textContent: "npm run node" }),
          ". This page will reload when it is up."));
    } else {
      notice.replaceChildren(
        el("h1", { textContent: "No election is open" }),
        el("p", {},
          "ZK Ballot is anonymous voting on a public blockchain: anyone can check the count, ",
          "and nobody can see who cast which ballot. An election starts when the election ",
          "office deploys its contract."),
        el("div", { className: "btn-row" },
          el("a", { className: "btn", href: "/admin", textContent: "Set up an election" }),
          el("a", { className: "btn btn-quiet", href: "/how-it-works", textContent: "How it works" })));
    }
    return true;
  }

  function renderTally(list, election) {
    const total = election.totalVotes;
    const top = Math.max(...election.candidates.map((c) => c.votes));
    list.replaceChildren(
      ...election.candidates.map((candidate) => {
        const share = total ? (candidate.votes / total) * 100 : 0;
        const fill = el("div", { className: "fill" });
        fill.style.width = `${share}%`;
        if (!candidate.votes) fill.dataset.zero = "";
        const leading = election.phase === "ended" && total > 0 && candidate.votes === top;
        const tied = election.candidates.filter((c) => c.votes === top).length > 1;
        return el("li", {},
          el("div", { className: "row" },
            el("span", { className: "name" },
              candidate.name,
              leading ? " " : null,
              leading
                ? el("span", { className: "tag tag-ink", textContent: tied ? "Tied" : "Winner" })
                : null),
            el("span", {
              className: "count",
              textContent: `${candidate.votes} (${share.toFixed(0)}%)`,
            })),
          el("div", { className: "track" }, fill));
      }),
    );
  }

  return {
    $, api, el, hex, short, shortField, plural, mono, setCopyable, toast, confirm, run, readableError,
    renderElectionHead, renderNotice, renderTally,
  };
})();
