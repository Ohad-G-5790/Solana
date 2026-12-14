/**
 * A mock Phantom for Playwright: registers through the Wallet Standard the
 * way the extension does (registerWallet: a "wallet-standard:register-wallet"
 * event, and an answer to "wallet-standard:app-ready"), under the name
 * "Phantom", with standard:connect/disconnect/events and the solana:* signing
 * features; it also injects the legacy window.phantom.solana provider so a
 * page that used the legacy adapter by mistake would show up in the log.
 *
 * What the person at the keyboard does is configurable: approve after N ms
 * (unlocking, reading the popup), close the popup (Phantom's 4001 "User
 * rejected the request."), or never answer (locked, popup lost behind other
 * windows). Silent connects (wallet-adapter's autoConnect) answer only for a
 * trusted site, without a popup, as Phantom does. Trust and the account
 * survive reloads (localStorage); the log of what the page asked survives
 * reloads too (sessionStorage), so a test can tell a popup from a silent
 * reconnect. Plain JavaScript in a string: tsx would add helpers to a real
 * function that do not exist inside the page.
 */
import type { Page } from "playwright";

export interface PhantomConfig {
  /** The account Phantom holds. */
  address: string;
  /** What the person does with the connect popup. */
  mode?: "approve" | "reject" | "hang";
  /** ms between the popup opening and the person's answer. */
  delay?: number;
  /** The site is trusted already (connected before): silent connects answer. */
  trusted?: boolean;
  /** What a silent connect does: answer (trusted: accounts, else 4001) or never answer. */
  silent?: "answer" | "hang";
  /** ms a silent connect takes. */
  silentDelay?: number;
  /** ms after the page starts before the extension registers (a slow extension). */
  registerAfter?: number;
}

/** What the page asked Phantom, in order: "connect" (a popup), "connect:silent", "disconnect", "legacy:connect" (must never happen). */
export type PhantomCall = "connect" | "connect:silent" | "disconnect" | "legacy:connect";

export const PHANTOM_SCRIPT = `(function (cfg) {
  var KEY = "__phantomMock";
  var A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  function bytes(address) {
    var n = 0n;
    for (var c of address) n = n * 58n + BigInt(A.indexOf(c));
    var out = new Uint8Array(32);
    for (var i = 31; i >= 0; i--) { out[i] = Number(n & 255n); n >>= 8n; }
    return out;
  }
  var saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) {}
  var state = {
    mode: cfg.mode || "approve",
    delay: cfg.delay || 0,
    silent: cfg.silent || "answer",
    silentDelay: cfg.silentDelay || 0,
    trusted: saved.trusted != null ? saved.trusted : !!cfg.trusted,
    address: saved.address || cfg.address
  };
  function persist() { try { localStorage.setItem(KEY, JSON.stringify({ trusted: state.trusted, address: state.address })); } catch (e) {} }
  function record(what) {
    try { var l = JSON.parse(sessionStorage.getItem(KEY + ".log") || "[]"); l.push(what); sessionStorage.setItem(KEY + ".log", JSON.stringify(l)); } catch (e) {}
  }
  var FEATURES = ["solana:signAndSendTransaction", "solana:signTransaction", "solana:signMessage"];
  var CHAINS = ["solana:mainnet", "solana:devnet", "solana:testnet"];
  function account(address) { return Object.freeze({ address: address, publicKey: bytes(address), chains: CHAINS, features: FEATURES, label: "Account 1" }); }
  var accounts = [];
  var listeners = [];
  function emit() { listeners.slice().forEach(function (f) { f({ accounts: accounts }); }); }
  function rejection() { var e = new Error("User rejected the request."); e.code = 4001; return e; }
  function grant() {
    state.trusted = true;
    persist();
    accounts = [account(state.address)];
    emit();
    return { accounts: accounts };
  }
  var pending = null;
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function connect(input) {
    if (input && input.silent) {
      record("connect:silent");
      if (state.silent === "hang") return new Promise(function () {});
      return wait(state.silentDelay).then(function () {
        if (!state.trusted) throw rejection();
        return grant();
      });
    }
    record("connect");
    window.__phantomPopup = true;
    return new Promise(function (resolve, reject) {
      pending = {
        approve: function () { pending = null; window.__phantomPopup = false; resolve(grant()); },
        reject: function () { pending = null; window.__phantomPopup = false; reject(rejection()); }
      };
      if (state.mode === "hang") return;
      var p = pending;
      setTimeout(function () { if (pending === p) (state.mode === "reject" ? p.reject : p.approve)(); }, state.delay);
    });
  }
  var signing = { version: "1.0.0", supportedTransactionVersions: ["legacy", 0] };
  var wallet = {
    version: "1.0.0",
    name: "Phantom",
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMDggMTA4Ij48cmVjdCB3aWR0aD0iMTA4IiBoZWlnaHQ9IjEwOCIgcng9IjI2IiBmaWxsPSIjQUI5RkYyIi8+PC9zdmc+",
    chains: CHAINS,
    get accounts() { return accounts.slice(); },
    features: {
      "standard:connect": { version: "1.0.0", connect: connect },
      "standard:disconnect": { version: "1.0.0", disconnect: function () { record("disconnect"); accounts = []; emit(); return Promise.resolve(); } },
      "standard:events": { version: "1.0.0", on: function (_event, f) { listeners.push(f); return function () { listeners = listeners.filter(function (g) { return g !== f; }); }; } },
      "solana:signAndSendTransaction": Object.assign({ signAndSendTransaction: function () { return Promise.reject(rejection()); } }, signing),
      "solana:signTransaction": Object.assign({ signTransaction: function () { return Promise.reject(rejection()); } }, signing),
      "solana:signMessage": { version: "1.0.0", signMessage: function () { return Promise.reject(rejection()); } }
    }
  };
  // the person at the keyboard, for the test: change what happens next, answer an open popup, switch accounts in Phantom
  window.__phantomMock = {
    set: function (next) { Object.assign(state, next); if ("trusted" in next || "address" in next) persist(); },
    answer: function (how) { if (pending) pending[how === "reject" ? "reject" : "approve"](); },
    // an account that approved this site arrives by itself; for any other Phantom says "no account" (accountChanged: null) until the page asks and the person approves
    switchTo: function (address, met) {
      state.address = address;
      if (met === false) { state.trusted = false; persist(); if (accounts.length) { accounts = []; emit(); } return; }
      persist();
      if (accounts.length) { accounts = [account(address)]; emit(); }
    },
    log: function () { try { return JSON.parse(sessionStorage.getItem(KEY + ".log") || "[]"); } catch (e) { return []; } }
  };
  function register() {
    // the legacy provider Phantom still injects; a page using it would pop a window on load
    var legacy = {
      isPhantom: true, isConnected: false, publicKey: null,
      connect: function () { record("legacy:connect"); return Promise.reject(rejection()); },
      disconnect: function () { return Promise.resolve(); },
      on: function () {}, off: function () {}
    };
    window.phantom = { solana: legacy };
    window.solana = legacy;
    window.isPhantomInstalled = true;
    // @wallet-standard/wallet registerWallet()
    var callback = function (api) { api.register(wallet); };
    try { window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: callback })); } catch (e) {}
    try { window.addEventListener("wallet-standard:app-ready", function (e) { callback(e.detail); }); } catch (e) {}
  }
  if (cfg.registerAfter) setTimeout(register, cfg.registerAfter); else register();
})`;

/** Install the mock Phantom on every page load of `page` (before its scripts run). */
export async function withPhantom(page: Page, cfg: PhantomConfig): Promise<void> {
  await page.addInitScript({ content: `${PHANTOM_SCRIPT}(${JSON.stringify(cfg)});` });
}

/** Everything the page asked the mock Phantom in this tab, across reloads. */
export async function phantomLog(page: Page): Promise<PhantomCall[]> {
  return page.evaluate(() => (window as unknown as { __phantomMock?: { log: () => PhantomCall[] } }).__phantomMock?.log() ?? []);
}

/** Change what the mock does next (mode, delay, trust…). */
export async function phantomSet(page: Page, next: Partial<PhantomConfig>): Promise<void> {
  await page.evaluate((n) => (window as unknown as { __phantomMock: { set: (n: unknown) => void } }).__phantomMock.set(n), next);
}

/** The person approves or closes a popup that is waiting. */
export async function phantomAnswer(page: Page, how: "approve" | "reject"): Promise<void> {
  await page.evaluate((h) => (window as unknown as { __phantomMock: { answer: (h: string) => void } }).__phantomMock.answer(h), how);
}

/** The person switches to another account inside Phantom (standard:events "change"). `met`: that account approved this site before. */
export async function phantomSwitch(page: Page, address: string, met = true): Promise<void> {
  await page.evaluate(
    ([a, m]) => (window as unknown as { __phantomMock: { switchTo: (a: string, m: boolean) => void } }).__phantomMock.switchTo(a, m),
    [address, met] as const,
  );
}

/**
 * Notes, on every animation frame from the first paint on, whether the connect
 * screen (".welcome") was ever visible: a reload with a trusted wallet must not
 * flash it. Read with `sawConnectScreen`.
 */
export async function watchConnectScreen(page: Page): Promise<void> {
  await page.addInitScript({
    content: `(function () {
      window.__sawConnectScreen = false;
      function tick() {
        var w = document.querySelector(".welcome");
        if (w && getComputedStyle(w).visibility !== "hidden" && w.getBoundingClientRect().height > 0) window.__sawConnectScreen = true;
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    })();`,
  });
}

export async function sawConnectScreen(page: Page): Promise<boolean> {
  return page.evaluate(() => !!(window as unknown as { __sawConnectScreen?: boolean }).__sawConnectScreen);
}
