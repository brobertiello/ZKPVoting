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

  function toast(message, kind = "info") {
    let host = $(".toasts");
    if (!host) {
      host = el("div", { className: "toasts", attrs: { role: "status", "aria-live": "polite" } });
      document.body.append(host);
    }
    const node = el("div", { className: "toast", textContent: message, data: { kind } });
    host.append(node);
    setTimeout(() => node.remove(), kind === "error" ? 9000 : 5000);
  }

  /* Run an async action from a button: disable it meanwhile, surface failures as a toast. */
  async function run(button, action) {
    const label = button.textContent;
    button.disabled = true;
    try {
      return await action();
    } catch (error) {
      toast(readableError(error), "error");
      return undefined;
    } finally {
      button.disabled = false;
      button.textContent = label;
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
    const address = $("[data-el=address]", head);
    address.textContent = short(election.address, 8, 6);
    address.title = election.address;
    $("[data-el=registered]", head).textContent = election.registered;
    $("[data-el=votes]", head).textContent = election.totalVotes;
    const root = $("[data-el=root]", head);
    root.textContent = shortField(election.merkleRoot);
    root.title = hex(election.merkleRoot);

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
    let title = null;
    let body = null;
    if (!state.node.connected) {
      title = "The chain isn't reachable";
      body = el("p", {},
        `Nothing answered at ${state.node.rpcUrl}. Start the local chain with `,
        el("code", { textContent: "npm run node" }),
        ", then reload this page.");
    } else if (!state.election) {
      title = "No election is open";
      body = el("p", {},
        "An election starts when the election office deploys its contract. ",
        "Until then there is nothing to register for or vote in.");
    }
    notice.hidden = !title;
    if (!title) return false;
    notice.replaceChildren(el("h2", { textContent: title }), body);
    if (state.node.connected) {
      notice.append(el("a", { className: "btn", href: "/admin", textContent: "Open the admin page" }));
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
                ? el("span", { className: "tag tag-flag", textContent: tied ? "Tied" : "Winner" })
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
    $, api, el, hex, short, shortField, plural, mono, toast, run, readableError,
    renderElectionHead, renderNotice, renderTally,
  };
})();
