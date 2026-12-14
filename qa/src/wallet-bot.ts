/**
 * Wallet bot: connects a mock Phantom (qa/src/mock-phantom.ts, Wallet
 * Standard like the extension) to the built dashboard the way people do, and
 * checks that connecting never gets stuck: a slow approval (unlocking, reading
 * the popup) still connects, a closed popup leaves a usable button and a clear
 * note, a wallet that never answers can be cancelled, a reload reconnects
 * silently, Disconnect sticks, an account switch shows the new wallet, and the
 * wallet list works on a phone (including Phantom's deep link on iOS Safari).
 *
 *   npx tsx qa/src/wallet-bot.ts                  builds the static site, runs every scenario
 *   npx tsx qa/src/wallet-bot.ts --no-build [--dir <out>] [--only a,d] [--shots qa/reports/wallet]
 *
 * Same static server, devnet fake and test wallet as the UI bot
 * (UI_BOT_CHROMIUM points at a Chromium binary when needed).
 */
import { mkdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";
import { phantomAnswer, phantomLog, phantomSet, phantomSwitch, sawConnectScreen, watchConnectScreen, withPhantom } from "./mock-phantom.ts";
// values from the UI bot come in through Ctx (or a dynamic import below): the UI bot imports this file while it
// runs, and a static import back would wait forever on its top-level await
import type { newPage as NewPage } from "./ui-bot.ts";

/** A second account in the same Phantom: a valid address with no band or venue on the fake devnet. */
const OTHER = "Vote111111111111111111111111111111111111111";
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const ANDROID_CHROME = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

export interface Ctx {
  browser: Browser;
  url: (p: string) => string;
  shot: (page: Page, name: string) => Promise<void>;
  /** The UI bot's page: its test wallet and faked devnet. */
  newPage: (browser: Browser, fake: Parameters<typeof NewPage>[1], width?: number) => Promise<Page>;
  /** The UI bot's band wallet (Son of a Pigeon on the faked devnet) and the site's base path. */
  address: string;
  base: string;
}

type Scenario = { id: string; title: string; run: (c: Ctx) => Promise<string | null> };

const yes = () => true;
const no = () => false;
const short4 = (a: string) => a.slice(0, 4);

/** Opens the wallet list from `button` and picks `wallet`. */
async function pick(page: Page, button: ReturnType<Page["locator"]>, wallet = "Phantom"): Promise<void> {
  await button.click();
  await page.locator(".wallet-adapter-modal-list").getByRole("button", { name: new RegExp(`^${wallet}`) }).first().click();
}

const cardButton = (page: Page) => page.locator(".connect-card .wallet-adapter-button-trigger");
const label = async (page: Page, sel: string) => ((await page.locator(sel).first().innerText().catch(() => "")) ?? "").trim();
const dashboard = (page: Page, ms = 8000) => page.waitForURL(/\/dashboard\/?$/, { timeout: ms }).then(yes, no);
const ownBand = (page: Page, ms = 8000) => page.locator("h1", { hasText: "Son of a Pigeon" }).first().waitFor({ timeout: ms }).then(yes, no);

export const SCENARIOS: Scenario[] = [
  {
    id: "a-slow-approval",
    title: "main page Connect your wallet, Phantom approved after 15 s (unlock + read): the button says it waits for Phantom, nothing is cancelled, the wallet's dashboard opens",
    async run({ browser, url, shot, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, delay: 15_000 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await pick(page, cardButton(page));
      await page.waitForTimeout(3000);
      const waiting = await label(page, ".connect-card .wallet-adapter-button-trigger");
      await shot(page, "a-waiting");
      // past the old 8 s cut-off: still waiting, nothing reset
      await page.waitForTimeout(7000);
      const still = await label(page, ".connect-card .wallet-adapter-button-trigger");
      const landed = await dashboard(page, 15_000);
      const band = await ownBand(page);
      const popups = (await phantomLog(page)).filter((c) => c === "connect").length;
      await shot(page, "a-connected");
      await page.close();
      if (!/approve in phantom/i.test(waiting)) return `while Phantom's popup is open the button reads "${waiting}" (want "Approve in Phantom…")`;
      if (!/approve in phantom/i.test(still)) return `10 s into the approval the attempt was dropped (button: "${still}")`;
      if (!landed || !band) return `the approval after 15 s did not open the wallet's dashboard (dashboard: ${landed}, band: ${band})`;
      if (popups !== 1) return `${popups} Phantom popups for one click`;
      return null;
    },
  },
  {
    id: "b-demo-banner",
    title: "/demo connect banner: connecting opens the wallet's own dashboard; the demo stays the demo band",
    async run({ browser, url, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, delay: 2500 });
      await page.goto(url("/demo/"), { waitUntil: "domcontentloaded" });
      const banner = page.locator(".connect-banner .wallet-adapter-button-trigger");
      await banner.waitFor({ timeout: 8000 });
      await pick(page, banner);
      await page.waitForTimeout(1200);
      const waiting = await label(page, ".connect-banner .wallet-adapter-button-trigger");
      const landed = await dashboard(page);
      const band = await ownBand(page);
      const demoLeft = (await page.locator(".demo-banner").count()) === 0;
      await page.goto(url("/demo/"), { waitUntil: "domcontentloaded" });
      await page.locator(".band-hero h1").first().waitFor({ timeout: 8000 }).catch(() => undefined);
      const demoHeading = ((await page.locator(".band-hero h1").first().textContent().catch(() => "")) ?? "").trim();
      await page.close();
      if (!/approve in phantom/i.test(waiting)) return `the banner button reads "${waiting}" while Phantom asks`;
      if (!landed || !band || !demoLeft) return `connecting from the demo banner does not open the wallet's dashboard (dashboard: ${landed}, band: ${band}, demo left: ${demoLeft})`;
      if (!demoHeading || /Son of a Pigeon/.test(demoHeading)) return `the demo shows "${demoHeading}" after connecting (want the demo band)`;
      return null;
    },
  },
  {
    id: "c-venue-demo-banner",
    title: "/venue-demo connect banner: connecting opens the wallet's own dashboard",
    async run({ browser, url, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, delay: 2500 });
      await page.goto(url("/venue-demo/"), { waitUntil: "domcontentloaded" });
      const banner = page.locator(".connect-banner .wallet-adapter-button-trigger");
      await banner.waitFor({ timeout: 8000 });
      await pick(page, banner);
      const landed = await dashboard(page);
      const band = await ownBand(page);
      await page.close();
      if (!landed || !band) return `connecting from the venue demo does not open the wallet's dashboard (dashboard: ${landed}, band: ${band})`;
      return null;
    },
  },
  {
    id: "d-reject",
    title: "the popup is closed (4001 User rejected the request): a short clear note, the button is usable at once, a retry connects",
    async run({ browser, url, shot, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, mode: "reject", delay: 1500 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await pick(page, cardButton(page));
      const note = page.getByText(/declined|closed the request|rejected/i).first();
      const told = await note.waitFor({ timeout: 6000 }).then(yes, no);
      const text = told ? ((await note.textContent()) ?? "").trim() : "";
      await shot(page, "d-rejected");
      const after = await label(page, ".connect-card .wallet-adapter-button-trigger");
      const icon = await page.locator(".connect-card .wallet-adapter-button-start-icon").count();
      // try again, and this time approve
      await phantomSet(page, { mode: "approve", delay: 800 });
      await pick(page, cardButton(page));
      const landed = await dashboard(page);
      const noteGone = !(await page.getByText(/declined|closed the request|rejected/i).first().isVisible().catch(() => false));
      await page.close();
      if (!told) return "closing Phantom's popup shows no note";
      if (text.length > 160) return `the note is long (${text.length} chars): "${text}"`;
      if (!/^connect your wallet$/i.test(after) || icon) return `after the popup closed the button reads "${after}" (wallet icon: ${icon > 0})`;
      if (!landed) return "a retry after closing the popup does not connect";
      if (!noteGone) return "the rejection note stays after a successful retry";
      return null;
    },
  },
  {
    id: "e-hung-wallet",
    title: "Phantom never answers (locked, popup lost): the page offers Cancel; after it the button is usable and another wallet connects; a late answer from Phantom changes nothing",
    async run({ browser, url, shot, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, mode: "hang" });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await pick(page, cardButton(page));
      await page.waitForTimeout(10_000);
      const waiting = await label(page, ".connect-card .wallet-adapter-button-trigger");
      const cancel = page.getByRole("button", { name: /^cancel/i }).first();
      const offered = await cancel.isVisible().catch(() => false);
      await shot(page, "e-hung");
      if (offered) await cancel.click();
      await page.waitForTimeout(500);
      const after = await label(page, ".connect-card .wallet-adapter-button-trigger");
      // another wallet
      await pick(page, cardButton(page), "Test Wallet");
      const landed = await dashboard(page);
      // Phantom's old popup is approved after all: the session stays with the wallet now connected
      await phantomAnswer(page, "approve");
      await page.waitForTimeout(1500);
      const stays = await page.locator(".wallet-panel").first().isVisible().catch(() => false);
      const button = await label(page, ".topbar .wallet-adapter-button-trigger");
      await page.close();
      if (!/approve in phantom/i.test(waiting)) return `10 s into a silent Phantom the button reads "${waiting}"`;
      if (!offered) return "a wallet that never answers leaves no Cancel";
      if (!/^connect your wallet$/i.test(after)) return `after Cancel the button reads "${after}"`;
      if (!landed) return "after cancelling Phantom another wallet does not connect";
      if (!stays || !button.includes(short4(ADDRESS))) return `a late approval in Phantom disturbed the session (panel: ${stays}, button: "${button}")`;
      return null;
    },
  },
  {
    id: "e3-repick-after-cancel",
    title: "Cancel, then Phantom again while its first popup is still open: the button offers \"Connect Phantom\" (not a dead or stuck state), a click asks Phantom again, and approving connects",
    async run({ browser, url, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, mode: "hang" });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await pick(page, cardButton(page));
      await page.waitForTimeout(2000);
      await page.getByRole("button", { name: /^cancel/i }).first().click();
      await page.waitForTimeout(500);
      await pick(page, cardButton(page));
      await page.waitForTimeout(1500);
      const offered = await label(page, ".connect-card .wallet-adapter-button-trigger");
      if (/^connect phantom$/i.test(offered)) await cardButton(page).click();
      await page.waitForTimeout(1500);
      const asking = await label(page, ".connect-card .wallet-adapter-button-trigger");
      await phantomAnswer(page, "approve");
      const landed = await dashboard(page);
      await page.close();
      if (!/^(connect|approve in) phantom/i.test(offered)) return `picking Phantom again while its popup is open shows "${offered}"`;
      if (!/approve in phantom/i.test(asking)) return `asking Phantom again shows "${asking}"`;
      if (!landed) return "approving Phantom's popup does not connect";
      return null;
    },
  },
  {
    id: "e2-silent-hang",
    title: "a remembered Phantom whose silent reconnect never answers: 'Reconnecting' with Cancel, then the connect screen; Cancel frees the button for another wallet",
    async run({ browser, url, shot, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, trusted: true, silent: "hang" });
      await page.goto(url("/faq/"), { waitUntil: "domcontentloaded" });
      await page.evaluate(() => localStorage.setItem("walletName", JSON.stringify("Phantom")));
      await page.goto(url("/dashboard/"), { waitUntil: "domcontentloaded" });
      const reconnecting = await page.getByText(/reconnecting/i).first().waitFor({ timeout: 4000 }).then(yes, no);
      await page.waitForTimeout(8000);
      const screen = await page.locator(".welcome").first().isVisible().catch(() => false);
      const cancel = page.getByRole("button", { name: /cancel/i }).first();
      const offered = await cancel.isVisible().catch(() => false);
      await shot(page, "e2-silent-hang");
      if (offered) await cancel.click();
      await page.waitForTimeout(500);
      const free = page.locator("main .wallet-adapter-button-trigger, .welcome .wallet-adapter-button-trigger").first();
      const after = (await free.innerText().catch(() => "")).trim();
      if (/connect wallet/i.test(after)) {
        await pick(page, free, "Test Wallet");
      }
      const connected = await page.locator(".wallet-panel").first().waitFor({ timeout: 8000 }).then(yes, no);
      const popups = (await phantomLog(page)).filter((c) => c === "connect").length;
      await page.close();
      if (!reconnecting) return "a remembered wallet does not show 'Reconnecting' while it reconnects";
      if (!offered) return "a silent reconnect that never answers offers no Cancel";
      if (!screen) return "8 s into a silent reconnect that never answers the page still waits (no connect screen)";
      if (!/connect wallet/i.test(after)) return `after Cancel the button reads "${after}"`;
      if (!connected) return "after cancelling, another wallet does not connect";
      if (popups) return "the page opened Phantom's popup by itself";
      return null;
    },
  },
  {
    id: "f-reload",
    title: "reload after connecting: silent reconnect, no popup, no flash of the connect screen",
    async run({ browser, url, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, delay: 800, silentDelay: 1500 });
      await watchConnectScreen(page);
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await pick(page, cardButton(page));
      const first = await dashboard(page);
      await page.locator(".wallet-panel").first().waitFor({ timeout: 8000 }).catch(() => undefined);
      const before = (await phantomLog(page)).length;
      await page.reload({ waitUntil: "domcontentloaded" });
      const back = await page.locator(".wallet-panel").first().waitFor({ timeout: 10_000 }).then(yes, no);
      const calls = (await phantomLog(page)).slice(before);
      const flash = await sawConnectScreen(page);
      await page.close();
      if (!first) return "the first connect did not open the dashboard";
      if (!back) return "after a reload the trusted wallet does not reconnect";
      if (calls.includes("connect")) return `the reload opened Phantom's popup (${calls.join(", ")})`;
      if (!calls.includes("connect:silent")) return `the reload did not reconnect silently (${calls.join(", ") || "no calls"})`;
      if (calls.includes("legacy:connect")) return "the legacy Phantom provider was used";
      if (flash) return "the connect screen flashed while the wallet reconnected";
      return null;
    },
  },
  {
    id: "g-disconnect",
    title: "Disconnect from the wallet menu: disconnected, the main page, and no reconnect on reload",
    async run({ browser, url, newPage, address: ADDRESS, base: BASE }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, delay: 500 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await pick(page, cardButton(page));
      await dashboard(page);
      await page.locator(".wallet-panel").first().waitFor({ timeout: 8000 }).catch(() => undefined);
      await page.locator(".topbar .wallet-adapter-button-trigger").first().click();
      await page.getByRole("menuitem", { name: /^disconnect$/i }).click();
      const home = await page.waitForURL((u) => u.pathname.replace(/\/$/, "") === BASE, { timeout: 8000 }).then(yes, no);
      const connectBtn = await page.locator(".public-top").getByRole("button", { name: /connect wallet/i }).waitFor({ timeout: 8000 }).then(yes, no);
      const remembered = await page.evaluate(() => localStorage.getItem("walletName"));
      const before = (await phantomLog(page)).length;
      // Phantom still trusts the site: a reload that tried would succeed
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForTimeout(3000);
      const calls = (await phantomLog(page)).slice(before);
      const dashLink = await page.getByRole("link", { name: /your dashboard/i }).count();
      const connectAgain = await page.locator(".public-top").getByRole("button", { name: /connect wallet/i }).count();
      await page.close();
      if (!home) return "Disconnect does not lead to the main page";
      if (!connectBtn) return "after Disconnect there is no Connect wallet button";
      if (remembered) return `the wallet is still remembered after Disconnect (${remembered})`;
      if (calls.some((c) => c.startsWith("connect")) || dashLink || !connectAgain) return `the wallet reconnected after Disconnect and a reload (${calls.join(", ")})`;
      return null;
    },
  },
  {
    id: "h-account-switch",
    title: "switching accounts inside Phantom: the session follows the new account (its own pages, its address on the button), and back",
    async run({ browser, url, shot, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, delay: 500 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await pick(page, cardButton(page));
      await dashboard(page);
      const band = await ownBand(page);
      await phantomSwitch(page, OTHER);
      // a wallet with no band or venue is asked to set up
      const setup = await page.waitForURL(/\/setup\/?$/, { timeout: 8000 }).then(yes, no);
      await page.waitForTimeout(500);
      const button = await label(page, ".topbar .wallet-adapter-button-trigger");
      const oldBand = await page.getByText("Son of a Pigeon").count();
      await shot(page, "h-switched");
      await phantomSwitch(page, ADDRESS);
      await page.waitForTimeout(800);
      const buttonBack = await label(page, ".topbar .wallet-adapter-button-trigger");
      await page.goto(url("/dashboard/"), { waitUntil: "domcontentloaded" });
      const bandBack = await ownBand(page, 10_000);
      await page.close();
      if (!band) return "the first account's band did not open";
      if (!setup) return "after switching to an account without a band the session still shows the old one";
      if (!button.startsWith(short4(OTHER))) return `after the switch the wallet button reads "${button}"`;
      if (oldBand) return "the old account's band is still on the page after the switch";
      if (!buttonBack.startsWith(short4(ADDRESS)) || !bandBack) return `switching back does not bring the band back (button: "${buttonBack}", band: ${bandBack})`;
      return null;
    },
  },
  {
    id: "h2-new-account",
    title: "switching to an account in Phantom that never approved this site: the page asks Phantom for it once and says so, and uses it after the approval; a refusal leaves a usable button",
    async run({ browser, url, shot, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, delay: 300 });
      await page.goto(url("/capstone/demo/"), { waitUntil: "domcontentloaded" });
      const button = page.locator(".public-main .wallet-adapter-button-trigger").first();
      await pick(page, button);
      const reads = (address: string) => page.waitForFunction((a) => document.querySelector(".public-main .wallet-adapter-button-trigger")?.textContent?.startsWith(a), short4(address), { timeout: 6000 }).then(yes, no);
      const first = await reads(ADDRESS);
      await phantomSet(page, { delay: 2500 });
      await phantomSwitch(page, OTHER, false);
      const told = await page.locator(".wallet-notice", { hasText: "You switched accounts in Phantom" }).waitFor({ timeout: 4000 }).then(yes, no);
      await shot(page, "h2-asked");
      const followed = await reads(OTHER);
      const asked = (await phantomLog(page)).filter((c) => c === "connect").length;
      await phantomSet(page, { mode: "reject", delay: 200 });
      await phantomSwitch(page, ADDRESS, false);
      const refused = await page.locator(".wallet-notice.bad").waitFor({ timeout: 5000 }).then(yes, no);
      await page.waitForTimeout(1500);
      const afterNo = (await phantomLog(page)).filter((c) => c === "connect").length;
      await phantomSet(page, { mode: "approve" });
      await pick(page, button);
      const again = await reads(ADDRESS);
      await page.close();
      if (!first) return "the first account did not connect";
      if (!told) return "the page does not say that the new account has to approve";
      if (!followed) return "after the approval the page does not use the new account";
      if (asked !== 2) return `Phantom was asked ${asked} times instead of twice`;
      if (!refused) return "a refusal in Phantom is not explained";
      if (afterNo !== 3) return `after a refusal Phantom is asked again (${afterNo - 2} times)`;
      if (!again) return "after a refusal the button does not connect any more";
      return null;
    },
  },
  {
    id: "h3-same-wallet-again",
    title: "Change wallet, then the same wallet: it connects with the account Phantom is on now (a wallet that never reported the switch)",
    async run({ browser, url, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, delay: 200 });
      await page.goto(url("/capstone/demo/"), { waitUntil: "domcontentloaded" });
      const button = page.locator(".public-main .wallet-adapter-button-trigger").first();
      const reads = (address: string) => page.waitForFunction((a) => document.querySelector(".public-main .wallet-adapter-button-trigger")?.textContent?.startsWith(a), short4(address), { timeout: 6000 }).then(yes, no);
      await pick(page, button);
      const first = await reads(ADDRESS);
      await phantomSet(page, { address: OTHER });
      await button.click();
      await page.locator(".wallet-adapter-dropdown-list").getByText("Change wallet").click();
      await page.locator(".wallet-adapter-modal-list").getByRole("button", { name: /^Phantom/ }).first().click();
      const followed = await reads(OTHER);
      await page.close();
      if (!first) return "the first account did not connect";
      if (!followed) return "picking Phantom again keeps the old account";
      return null;
    },
  },
  {
    id: "i-phone",
    title: "phone width (390 px): the wallet list fits, Phantom connects, the waiting note fits",
    async run({ browser, url, shot, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 }, 390);
      await withPhantom(page, { address: ADDRESS, delay: 2500 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await cardButton(page).click();
      const modal = page.locator(".wallet-adapter-modal-wrapper");
      await modal.waitFor({ timeout: 5000 });
      await page.waitForTimeout(300);
      const box = await modal.boundingBox();
      const item = page.locator(".wallet-adapter-modal-list").getByRole("button", { name: /^Phantom/ }).first();
      const itemBox = await item.boundingBox();
      const close = await page.locator(".wallet-adapter-modal-button-close").isVisible();
      const shown: string[] = [];
      for (const name of ["Phantom", "Solflare", "Backpack", "OKX Wallet", "Jupiter"]) if (await modal.getByRole("button", { name: new RegExp(`^${name}`) }).isVisible()) shown.push(name);
      await shot(page, "i-phone-modal");
      await item.click();
      await page.waitForTimeout(1500);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      const notes = await page.locator("[role=status]").filter({ visible: true }).evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]));
      await shot(page, "i-phone-waiting");
      const landed = await dashboard(page);
      const topBtn = await page.locator(".topbar .wallet-adapter-button-trigger").first().boundingBox();
      await page.close();
      if (!box || box.x < 0 || box.x + box.width > 390) return `the wallet list does not fit a phone (${JSON.stringify(box)})`;
      if (!itemBox || itemBox.height < 40) return `the Phantom entry is not a comfortable tap target (${JSON.stringify(itemBox)})`;
      if (!close) return "the wallet list has no visible close button on a phone";
      if (shown.length !== 5) return `with Phantom installed, the wallet list shows only ${shown.join(", ")}`;
      if (over > 1) return `the page scrolls sideways while connecting (+${over}px)`;
      if (notes.some(([l, r]) => l < 0 || r > 390)) return `a note does not fit the phone (${JSON.stringify(notes)})`;
      if (!landed) return "connecting on a phone does not open the dashboard";
      if (!topBtn || topBtn.x + topBtn.width > 390) return `the wallet button does not fit the phone's top bar (${JSON.stringify(topBtn)})`;
      return null;
    },
  },
  {
    id: "i2-ios-deeplink",
    title: "iPhone Safari (no extensions): Phantom is offered and opens this page in Phantom's in-app browser (phantom.com/ul/browse), Backpack in Backpack's",
    async run({ browser, url }) {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, userAgent: IPHONE_SAFARI, isMobile: true, hasTouch: true });
      await page.route(/api\.devnet\.solana\.com|api\.coingecko\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"jsonrpc":"2.0","id":1,"result":null}' }));
      let opened = "";
      await page.route(/phantom\.com|backpack\.app/, (r) => {
        opened = r.request().url();
        return r.fulfill({ status: 200, contentType: "text/html", body: "<p>A wallet</p>" });
      });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      const start = page.url();
      await cardButton(page).click();
      const list = page.locator(".wallet-adapter-modal-wrapper");
      await list.waitFor({ timeout: 5000 });
      const phantom = list.getByRole("button", { name: /^Phantom/ }).first();
      const offered = await phantom.isVisible().catch(() => false);
      if (offered) await phantom.click();
      await page.waitForURL(/phantom\.com/, { timeout: 8000 }).catch(() => undefined);
      const phantomLink = opened;
      opened = "";
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await cardButton(page).click();
      await list.getByRole("button", { name: /^Backpack/ }).first().click();
      await page.waitForURL(/backpack\.app/, { timeout: 8000 }).catch(() => undefined);
      await page.close();
      if (!offered) return "Phantom is not in the wallet list on iPhone Safari";
      if (!phantomLink.startsWith(`https://phantom.com/ul/browse/${encodeURIComponent(start)}?ref=`)) return `Phantom was not opened with this page (${phantomLink || "nothing opened"})`;
      if (!opened.startsWith(`https://backpack.app/ul/v1/browse/${encodeURIComponent(start)}?ref=`)) return `Backpack was not opened with this page (${opened || "nothing opened"})`;
      return null;
    },
  },
  {
    id: "i3-android",
    title: "Android Chrome: the phone's own wallet entry has a plain name, and Phantom opens this page in Phantom's app",
    async run({ browser, url }) {
      const page = await browser.newPage({ viewport: { width: 412, height: 915 }, userAgent: ANDROID_CHROME, isMobile: true, hasTouch: true });
      await page.route(/api\.devnet\.solana\.com|api\.coingecko\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"jsonrpc":"2.0","id":1,"result":null}' }));
      let opened = "";
      await page.route(/phantom\.com/, (r) => {
        opened = r.request().url();
        return r.fulfill({ status: 200, contentType: "text/html", body: "<p>A wallet</p>" });
      });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      const start = page.url();
      await cardButton(page).click();
      const list = page.locator(".wallet-adapter-modal-list");
      await list.waitFor({ timeout: 5000 });
      const rows = (await list.getByRole("button").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
      await list.getByRole("button", { name: /^Phantom/ }).click();
      await page.waitForURL(/phantom\.com/, { timeout: 8000 }).catch(() => undefined);
      await page.close();
      if (!rows.includes("Wallet app on this phone")) return `the phone's own wallet entry is missing or has another name (${rows.join(", ")})`;
      if (!opened.startsWith(`https://phantom.com/ul/browse/${encodeURIComponent(start)}?ref=`)) return `Phantom was not opened with this page (${opened || "nothing opened"})`;
      return null;
    },
  },
  {
    id: "j-late-extension",
    title: "a remembered Phantom whose extension registers 2 s after the page starts: it still reconnects silently (not forgotten), never through the legacy provider",
    async run({ browser, url, newPage, address: ADDRESS }) {
      const page = await newPage(browser, { band: true, delay: 0 });
      await withPhantom(page, { address: ADDRESS, trusted: true, registerAfter: 2000 });
      await page.goto(url("/faq/"), { waitUntil: "domcontentloaded" });
      await page.evaluate(() => localStorage.setItem("walletName", JSON.stringify("Phantom")));
      const before = (await phantomLog(page)).length;
      await page.goto(url("/dashboard/"), { waitUntil: "domcontentloaded" });
      const back = await page.locator(".wallet-panel").first().waitFor({ timeout: 10_000 }).then(yes, no);
      const calls = (await phantomLog(page)).slice(before);
      await page.close();
      if (calls.includes("legacy:connect")) return "the legacy Phantom provider was asked to connect";
      if (calls.includes("connect")) return "a popup opened on load";
      if (!back) return `a slow-registering Phantom was forgotten instead of reconnecting (${calls.join(", ") || "no calls"})`;
      return null;
    },
  },
];

/** Every scenario (or those whose id starts with one of `only`), against the static site in `dir`. */
export async function runWalletBot(dir: string, opts: { only?: string[]; log?: (l: string) => void; shots?: string } = {}): Promise<{ id: string; ok: boolean; detail: string }[]> {
  const log = opts.log ?? (() => undefined);
  const { chromium } = await import("playwright");
  const { ADDRESS, BASE, newPage, serve } = await import("./ui-bot.ts");
  const server = await serve(dir);
  const url = (p: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}${BASE}${p}`;
  const browser = await chromium.launch(process.env.UI_BOT_CHROMIUM ? { executablePath: process.env.UI_BOT_CHROMIUM } : {});
  if (opts.shots) mkdirSync(opts.shots, { recursive: true });
  const shot = async (page: Page, name: string) => {
    if (opts.shots) await page.screenshot({ path: join(opts.shots, `${name}.png`) }).catch(() => undefined);
  };
  const out: { id: string; ok: boolean; detail: string }[] = [];
  try {
    for (const s of SCENARIOS.filter((s) => !opts.only?.length || opts.only.some((o) => s.id.startsWith(o)))) {
      const t = Date.now();
      let detail: string | null;
      try {
        detail = await s.run({ browser, url, shot, newPage, address: ADDRESS, base: BASE });
      } catch (e) {
        detail = `threw: ${(e as Error).message.split("\n")[0].slice(0, 300)}`;
      }
      out.push({ id: s.id, ok: detail === null, detail: detail ?? "ok" });
      log(`${detail === null ? "ok  " : "FAIL"} ${s.id} (${((Date.now() - t) / 1000).toFixed(1)} s): ${detail ?? "ok"}`);
    }
  } finally {
    await browser.close();
    server.close();
  }
  return out;
}

// npx tsx qa/src/wallet-bot.ts [--no-build] [--dir <out>] [--only a,d] [--shots <dir>]
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), "../../..");
  const arg = (name: string) => {
    const at = process.argv.indexOf(name);
    return at === -1 ? undefined : process.argv[at + 1];
  };
  if (!process.argv.includes("--no-build") && !arg("--dir")) {
    console.log("building the static dashboard…");
    const failed = (await import("./ui-bot.ts")).buildStatic(root);
    if (failed) {
      console.error(`static build failed: ${failed}`);
      process.exit(1);
    }
  }
  const shots = process.argv.includes("--shots") ? resolve(arg("--shots") ?? "qa/reports/wallet") : undefined;
  const results = await runWalletBot(resolve(arg("--dir") ?? join(root, "packages/web/out")), { only: arg("--only")?.split(","), log: console.log, shots });
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nWallet bot: ${passed}/${results.length} scenarios pass`);
  process.exit(passed === results.length ? 0 : 1);
}
