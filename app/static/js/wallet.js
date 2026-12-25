"use strict";

/*
 * Wallet connection for the registration step.
 *
 * Two kinds of wallet are supported: an injected browser wallet (MetaMask), and,
 * on a local development chain only, the node's own unlocked test accounts.
 * The second exists so the whole flow can be demonstrated from one browser.
 */

const Wallet = (() => {
  const REMEMBER = "zkballot:wallet";
  const MAX_TEST_ACCOUNTS = 8; // enough for a demo without a scrolling menu
  const listeners = [];
  let current = null; // { kind: "injected" | "test", address, signer }
  let testAccounts = [];
  let visible = true;

  const get = () => current;
  const onChange = (listener) => listeners.push(listener);

  /* "Account 3" for one of the local test accounts, so the same voter reads the
     same on every page; null for any other address. */
  function nameOf(address) {
    const index = testAccounts.findIndex((a) => a.toLowerCase() === address?.toLowerCase());
    return index === -1 ? null : `Account ${index + 1}`;
  }

  /* The wallet is only needed to register, so pages hide the control after that. */
  function setVisible(next) {
    visible = next;
    const host = UI.$("#wallet");
    if (host && (!next || host.childElementCount)) host.hidden = !next;
  }

  function set(next) {
    current = next;
    if (next) localStorage.setItem(REMEMBER, JSON.stringify({ kind: next.kind, address: next.address }));
    else localStorage.removeItem(REMEMBER);
    render();
    listeners.forEach((listener) => listener(current));
  }

  /* Make sure the injected wallet is on the chain the election lives on. */
  async function ensureChain(provider) {
    const { chainId } = await provider.getNetwork();
    if (Number(chainId) === App.chainId) return;
    const wanted = "0x" + App.chainId.toString(16);
    try {
      await provider.send("wallet_switchEthereumChain", [{ chainId: wanted }]);
    } catch (error) {
      if (error?.error?.code !== 4902 && error?.code !== 4902) throw error;
      await provider.send("wallet_addEthereumChain", [{
        chainId: wanted,
        chainName: "Local development chain",
        rpcUrls: [App.rpcUrl],
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      }]);
    }
  }

  async function connectInjected({ silent = false } = {}) {
    let provider = new ethers.BrowserProvider(window.ethereum);
    const accounts = await provider.send(silent ? "eth_accounts" : "eth_requestAccounts", []);
    if (!accounts.length) return;
    await ensureChain(provider);
    provider = new ethers.BrowserProvider(window.ethereum);
    const signer = await provider.getSigner();
    set({ kind: "injected", address: await signer.getAddress(), signer });
  }

  async function connectTest(address) {
    const provider = new ethers.JsonRpcProvider(App.rpcUrl);
    provider.pollingInterval = 500;
    const signer = await provider.getSigner(address);
    set({ kind: "test", address: await signer.getAddress(), signer });
  }

  function render() {
    const host = UI.$("#wallet");
    if (!host) return;
    const { el, short } = UI;

    const hadFocus = host.contains(document.activeElement);
    const summary = el("summary", { className: current ? "btn btn-quiet btn-small" : "btn" });
    if (current) {
      const name = nameOf(current.address);
      summary.append(name ? `${name} ` : "", UI.mono(current.address));
    } else {
      summary.textContent = "Connect wallet";
    }

    const menu = el("div", { className: "wallet-menu" });
    const choose = (action) => async () => {
      host.open = false;
      try {
        await action();
      } catch (error) {
        UI.toast(UI.readableError(error), "error");
      }
    };

    if (window.ethereum) {
      menu.append(
        el("p", { className: "wallet-heading", textContent: "Browser wallet" }),
        el("button", {
          type: "button",
          onclick: choose(() => connectInjected()),
          attrs: current?.kind === "injected" ? { "aria-current": "true" } : {},
        }, "MetaMask or compatible"),
      );
    }

    if (testAccounts.length) {
      menu.append(el("p", { className: "wallet-heading", textContent: "Local test accounts" }));
      testAccounts.forEach((address, index) => {
        menu.append(el("button", {
          type: "button",
          onclick: choose(() => connectTest(address)),
          attrs: current?.address === address ? { "aria-current": "true" } : {},
        },
        el("span", { textContent: `Account ${index + 1}` }),
        el("span", { className: "mono muted", textContent: short(address) })));
      });
    }

    if (!window.ethereum && !testAccounts.length) {
      menu.append(el("p", {
        className: "wallet-empty small muted",
        textContent: "No wallet found. Install MetaMask, or run the app against a local development chain to use its test accounts.",
      }));
    }

    if (current) {
      menu.append(el("button", { type: "button", onclick: choose(() => set(null)) }, "Disconnect"));
    }

    host.replaceChildren(summary, menu);
    host.hidden = !visible;
    if (hadFocus) summary.focus(); // the old summary was just replaced
  }

  async function init() {
    if (!UI.$("#wallet") || !App.chainId) return;
    if (App.localChain) {
      try {
        testAccounts = (await UI.api("/api/node/accounts")).accounts.slice(0, MAX_TEST_ACCOUNTS);
      } catch {
        testAccounts = [];
      }
    }
    render();

    // Restore the previous session's wallet without prompting.
    const remembered = JSON.parse(localStorage.getItem(REMEMBER) || "null");
    try {
      if (remembered?.kind === "test" && testAccounts.includes(remembered.address)) {
        await connectTest(remembered.address);
      } else if (remembered?.kind === "injected" && window.ethereum) {
        await connectInjected({ silent: true });
      }
    } catch {
      set(null);
    }

    window.ethereum?.on?.("accountsChanged", () => {
      if (current?.kind === "injected") connectInjected({ silent: true }).catch(() => set(null));
    });

    // Close the menu on a click elsewhere, on Escape, and when focus moves on.
    const host = UI.$("#wallet");
    document.addEventListener("click", (event) => {
      if (host.open && !host.contains(event.target)) host.open = false;
    });
    host.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !host.open) return;
      host.open = false;
      host.querySelector("summary").focus();
    });
    host.addEventListener("focusout", (event) => {
      if (host.open && event.relatedTarget && !host.contains(event.relatedTarget)) host.open = false;
    });
  }

  return { init, get, onChange, nameOf, setVisible };
})();
