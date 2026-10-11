/**
 * UI bot: drives the built dashboard in a real browser the way a band would
 * and checks that it is intuitive, not how it looks: one clear next step,
 * nothing personal before a wallet connects, your data right after, plain
 * words, named controls, the same controls everywhere, fast first paint even
 * when the chain is slow, no sideways scrolling on a phone.
 *
 *   npx tsx qa/src/ui-bot.ts                       builds the static site, prints the checks
 *   npx tsx qa/src/ui-bot.ts --no-build --shots qa/reports/ui
 *                                                  reuse the last build, save screenshots
 *
 * The wallet is a test wallet that holds only a public address and cannot
 * sign, and for the wallet checks a mock Phantom (qa/src/mock-phantom.ts);
 * devnet answers are faked inside the browser, so the bot needs no network. UI_BOT_CHROMIUM points at a Chromium binary when Playwright's own
 * download is not available.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Page } from "playwright";

export interface UiCheck {
  id: string;
  title: string;
  ok: boolean;
  detail: string;
}

export const UI_CHECKS: { id: string; title: string }[] = [
  { id: "ux-public-first", title: "the main page is a short pitch with the email sign-up in view, exactly two ways in (Explore as a band, Explore as a venue), Follow us on X, Connect your wallet, and a Get updates link in the top bar; no app menu or band data on it" },
  { id: "ux-connect-shows-mine", title: "connecting a wallet shows that wallet's own data right away" },
  { id: "ux-wallet-connect", title: "connecting Phantom never gets stuck: an approval that takes 15 s (unlock, read) still opens the wallet's dashboard while the button says to approve in Phantom; a closed popup leaves a usable button and a one-line reason, and a retry connects; a wallet that never answers can be cancelled and another one picked" },
  { id: "ux-wallet-session", title: "the wallet session holds: a reload reconnects a trusted Phantom silently (no popup, no flash of the connect screen), Disconnect sticks across a reload, and switching accounts in Phantom switches the session" },
  { id: "ux-demo-separate", title: "the demo band and a connected wallet's own band are two places: with a wallet connected, the demo still opens the demo band (never the wallet's band, its setup or a connect screen), one click leads back to the wallet's band, and the demo's connect-wallet banner opens the wallet's own account" },
  { id: "ux-new-wallet-setup", title: "a new wallet is asked whether it is an artist or a venue, each choice opens its own setup form, every band page sends it there, and a fan can still open a show" },
  { id: "ux-next-step", title: "a band without a tour sees one obvious next step" },
  { id: "ux-create-tour", title: "creating a tour takes four answers, shows the route, the drive home and the money (Greenroom fee included) before anything is booked, and lets the band reorder it" },
  { id: "ux-booked-tour", title: "after booking, the dashboard shows your own tour in fans and euros: planned days, booked by you, what waits on whom, your show pages, your activity only, also on a phone" },
  { id: "ux-fast-paint", title: "every page shows its heading within 1.5 s even when the chain answers slowly" },
  { id: "ux-phone-width", title: "no sideways scrolling at phone width (390 px), and nothing in the header is cut off" },
  { id: "ux-names", title: "every button, link and field has an accessible name" },
  { id: "ux-headings-nav", title: "one main heading per page and the current page is marked in the navigation" },
  { id: "ux-plain-language", title: "band-facing pages speak plainly (no lamports, bps, PDAs or shell commands)" },
  { id: "ux-shared-controls", title: "buttons come from the shared set (btn, chip, choice, icon) so they look and behave alike" },
  { id: "ux-activity-grouped", title: "the agent feed tells the tour in phases, says who speaks, and starts compact" },
  { id: "ux-funds", title: "both demos and a band's own wallet have Funds: what the shows paid at settlement, and a withdraw to a Solana wallet (simulated in the demos, a bank account named as coming)" },
  { id: "ux-agent-venue", title: "an agent is made in a few clicks, named after the band or venue it works for, tries its first deals at once and leads to the email to get it live; the venue demo is an app of its own (dashboard, irregular nights, funds, its agent) and says its agent books for profit and still gives smaller artists a stage" },
  { id: "ux-reorganize", title: "when dates are cancelled, the dashboard offers to reorganize the tour: each lost date with ways to keep it or drop it, the agent's pick on top, and the new route before anything is booked" },
  { id: "ux-guest-path", title: "visitors without a wallet can still explore (demo band, venues, route planner): a live-demo banner, no wallet asked, prices in the currency they pick (EUR, USD, SOL, BTC), one connect-wallet banner, a Follow us on X button under the main page's buttons, questions and answers for search engines, and the logo always leads back to the main page" },
];

export const BASE = "/Solana";
export const ROOT = resolve(fileURLToPath(import.meta.url), "../../..");
export const ADDRESS = "cSppNhmf1Ng2JAyf5UeNb7Di9mukwRDjBgcRXvTCfsj";
const PAGES = [
  "/",
  "/dashboard/",
  "/demo/",
  "/approvals/",
  "/venues/",
  "/planner/",
  "/band/",
  "/feed/",
  "/funds/",
  "/tour/new/",
  "/tour/reorganize/",
  "/agents/",
  "/agents/new/",
  "/venue-demo/",
  "/venue-demo/nights/",
  "/venue-demo/funds/",
  "/venue-demo/agent/",
  "/privacy/",
  "/impressum/",
  "/faq/",
];
/** Pages a connected wallet is looked at on; the main page and the demos are looked at as they are (connecting there opens the dashboard). */
const WALLET_PAGE = (p: string) => p !== "/" && p !== "/demo/" && !p.startsWith("/venue-demo/");
const TYPES: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".txt": "text/plain", ".jsonl": "text/plain", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" };

export function serve(dir: string): Promise<Server> {
  const server = createServer((req, res) => {
    let p = decodeURIComponent((req.url ?? "/").split("?")[0]);
    if (!p.startsWith(BASE)) {
      res.writeHead(404).end();
      return;
    }
    p = p.slice(BASE.length) || "/";
    let file = join(dir, p);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file) && existsSync(`${file}.html`)) file = `${file}.html`;
    if (!existsSync(file)) {
      res.writeHead(404, { "content-type": "text/html" }).end(existsSync(join(dir, "404.html")) ? readFileSync(join(dir, "404.html")) : "not found");
      return;
    }
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

/** The Show account's discriminator, base58 as RPC memcmp filters carry it. */
const SHOW_DISC_BYTES = Buffer.from(
  (JSON.parse(readFileSync(join(ROOT, "packages/web/src/idl/greenroom.json"), "utf8")) as { accounts: { name: string; discriminator: number[] }[] }).accounts.find((a) => a.name === "Show")!.discriminator
);
const SHOW_DISC = (() => {
  const bytes = [...SHOW_DISC_BYTES];
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) {
    out = A[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) if (b === 0) out = "1" + out; else break;
  return out;
})();

function b58(s: string): Uint8Array {
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(A.indexOf(c));
  const out = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(n & 255n);
    n >>= 8n;
  }
  return out;
}

/** BandProfile account bytes (discriminator from the IDL, borsh fields). */
function bandProfile(name: string, genre: string, toursCreated: number): string {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [Uint8Array.from([30, 82, 126, 201, 225, 188, 124, 31]), b58(ADDRESS)];
  for (const s of [name, genre]) {
    const b = enc.encode(s);
    const len = new Uint8Array(4);
    new DataView(len.buffer).setUint32(0, b.length, true);
    parts.push(len, b);
  }
  const counters = new Uint8Array(24);
  new DataView(counters.buffer).setUint32(0, toursCreated, true);
  parts.push(counters, Uint8Array.from([255]));
  return Buffer.concat(parts.map((p) => Buffer.from(p))).toString("base64");
}

interface Fake {
  band: boolean;
  /** The band has booked a tour from the dashboard: three shows on chain. */
  tour?: boolean;
  /** ms every RPC answer waits (a slow public devnet). */
  delay: number;
}

/**
 * A Wallet Standard wallet that holds only a public address and cannot sign.
 * Plain JavaScript in a string: tsx would add helpers to a real function that
 * do not exist inside the page.
 */
const WALLET_SCRIPT = `(function (address) {
  var A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  var n = 0n;
  for (var c of address) n = n * 58n + BigInt(A.indexOf(c));
  var bytes = new Uint8Array(32);
  for (var i = 31; i >= 0; i--) { bytes[i] = Number(n & 255n); n >>= 8n; }
  var account = { address: address, publicKey: bytes, chains: ["solana:devnet"], features: ["solana:signTransaction"] };
  var listeners = [];
  var wallet = {
    version: "1.0.0",
    name: "Test Wallet",
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=",
    chains: ["solana:devnet"],
    accounts: [],
    features: {
      "standard:connect": { version: "1.0.0", connect: async function () { wallet.accounts = [account]; listeners.forEach(function (f) { f({ accounts: wallet.accounts }); }); return { accounts: wallet.accounts }; } },
      "standard:disconnect": { version: "1.0.0", disconnect: async function () { wallet.accounts = []; } },
      "standard:events": { version: "1.0.0", on: function (_e, f) { listeners.push(f); return function () {}; } },
      "solana:signTransaction": { version: "1.0.0", supportedTransactionVersions: ["legacy", 0], signTransaction: async function () { throw new Error("test wallet cannot sign"); } }
    }
  };
  function register(api) { api.register(wallet); }
  window.addEventListener("wallet-standard:app-ready", function (e) { register(e.detail); });
  window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: register }));
})`;

/**
 * Three shows as a dashboard booking leaves them on chain, encoded with the
 * program's IDL: Berlin on sale (day 1), Leipzig waiting for its venue (day 3),
 * Hamburg confirmed (day 6). Dates follow the demo clock (2 s per tour day).
 */
async function bookedShows(root: string): Promise<Map<string, string>> {
  // CommonJS packages: the namespace or its default, whichever the loader gives
  const anchorMod = await import("@anchor-lang/core");
  const anchor = ((anchorMod as unknown as { default?: typeof anchorMod }).default ?? anchorMod) as typeof anchorMod;
  const bnMod = await import("bn.js");
  const BN = ((bnMod as { default?: unknown }).default ?? bnMod) as typeof import("bn.js");
  const { PublicKey, Keypair } = await import("@solana/web3.js");
  const idl = JSON.parse(readFileSync(join(root, "packages/web/src/idl/greenroom.json"), "utf8"));
  const venues = JSON.parse(readFileSync(join(root, "packages/web/public/venue-profiles.json"), "utf8")).venues as Record<string, { authority: string; profile: string }>;
  const coder = new anchor.BorshAccountsCoder(idl);
  const band = new PublicKey(ADDRESS);
  const PROGRAM = new PublicKey("4KSaYomRjbnijK1yAELZEGFMPsoPE6u7unY2T6mASUT8");
  const now = Math.floor(Date.now() / 1000);
  const plan: [string, number, string, number][] = [
    ["huxleys-neue-welt-berlin", 0, "OnSale", 4],
    ["taeubchenthal-leipzig", 2, "Proposed", 0],
    ["grosse-freiheit-36-hamburg", 5, "Confirmed", 12],
  ];
  const out = new Map<string, string>();
  // the tour itself, marked as booked in the dashboard (region APP_REGION)
  const bandProfile = PublicKey.findProgramAddressSync([Buffer.from("band"), band.toBuffer()], PROGRAM)[0];
  const tourId = Buffer.alloc(4);
  const tour = PublicKey.findProgramAddressSync([Buffer.from("tour"), bandProfile.toBuffer(), tourId], PROGRAM)[0];
  const tourData = await coder.encode("Tour", { band_profile: bandProfile, tour_id: 0, name: "Son of a Pigeon tour 1", region: "Greenroom app", starts_at: new BN(now - 120), ends_at: new BN(now + 8 * 3600), shows_count: 3, bump: 255 });
  out.set(tour.toBase58(), Buffer.from(tourData).toString("base64"));
  for (const [id, day, state, sold] of plan) {
    const v = venues[id];
    const deadline = now + 1800 + day * 2;
    const data = await coder.encode("Show", {
      tour: PublicKey.default,
      band_profile: PublicKey.default,
      venue_profile: new PublicKey(v.profile),
      band_authority: band,
      venue_authority: new PublicKey(v.authority),
      date: new BN(deadline + 1800),
      ticket_price_lamports: new BN(200_000),
      capacity: 20,
      threshold_bps: 5000,
      threshold_deadline: new BN(deadline),
      band_bps: 6500,
      venue_bps: 3500,
      tickets_sold: sold,
      tickets_refunded: 0,
      escrow_lamports: new BN(sold * 200_000),
      state: { [state]: {} },
      bump: 255,
      vault_bump: 255,
      payees: [],
    });
    out.set(Keypair.generate().publicKey.toBase58(), Buffer.from(data).toString("base64"));
  }
  return out;
}

export async function newPage(browser: Browser, fake: Fake, width = 1280, root = ROOT): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  await page.addInitScript({ content: `${WALLET_SCRIPT}(${JSON.stringify(ADDRESS)});` });
  const profile = fake.band ? bandProfile("Son of a Pigeon", "indie", fake.tour ? 1 : 0) : null;
  const shows = fake.tour ? await bookedShows(root) : new Map<string, string>();
  const { PublicKey } = await import("@solana/web3.js");
  const bandKey = PublicKey.findProgramAddressSync([Buffer.from("band"), new PublicKey(ADDRESS).toBuffer()], new PublicKey("4KSaYomRjbnijK1yAELZEGFMPsoPE6u7unY2T6mASUT8"))[0].toBase58();
  // exchange rates for the currency switch: fixed, so amounts are predictable
  await page.route(/api\.coingecko\.com/, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ solana: { eur: 150 }, bitcoin: { eur: 60000 }, "usd-coin": { eur: 0.9 } }) }),
  );
  await page.route(/api\.devnet\.solana\.com/, async (route) => {
    const req = JSON.parse(route.request().postData() || "{}") as { id: number; method: string; params: unknown[] } | { id: number; method: string; params: unknown[] }[];
    const answer = (r: { method: string; params: unknown[] }) => {
      const ctx = { context: { slot: 1 } };
      const owner = "4KSaYomRjbnijK1yAELZEGFMPsoPE6u7unY2T6mASUT8";
      switch (r.method) {
        case "getAccountInfo": {
          // the band's profile, its shows; any other account (a fan's ticket) does not exist
          const key = r.params[0] as string;
          const data = shows.get(key) ?? (key === bandKey ? profile : null);
          return { ...ctx, value: data ? { data: [data, "base64"], executable: false, lamports: 2_000_000, owner, rentEpoch: 0, space: 100 } : null };
        }
        case "getMultipleAccounts":
          return { ...ctx, value: (r.params[0] as string[]).map((k) => ({ data: [shows.get(k) ?? "", "base64"], executable: false, lamports: 1, owner, rentEpoch: 0, space: 0 })) };
        case "getBalance":
          return { ...ctx, value: 1_500_000_000 };
        case "getProgramAccounts": {
          // only Show queries (discriminator filter at offset 0) get the booked shows; tickets: none
          const filters = ((r.params[1] as { filters?: { memcmp?: { offset: number; bytes: string } }[] } | undefined)?.filters ?? []).map((f) => f.memcmp).filter(Boolean);
          const disc = filters.find((f) => f!.offset === 0)?.bytes;
          if (disc && disc !== SHOW_DISC) return [];
          return [...shows].filter(([, data]) => Buffer.from(data, "base64").subarray(0, 8).equals(SHOW_DISC_BYTES)).map(([pubkey, data]) => ({ pubkey, account: { data: [data, "base64"], executable: false, lamports: 1, owner, rentEpoch: 0, space: 0 } }));
        }
        case "getSignaturesForAddress":
          return [];
        case "getLatestBlockhash":
          return { ...ctx, value: { blockhash: "11111111111111111111111111111111", lastValidBlockHeight: 100 } };
        case "getSlot":
          return 1;
        case "getBlockTime":
          return Math.floor(Date.now() / 1000);
        default:
          return null;
      }
    };
    if (fake.delay) await new Promise((r) => setTimeout(r, fake.delay));
    const body = Array.isArray(req) ? req.map((r) => ({ jsonrpc: "2.0", id: r.id, result: answer(r) })) : { jsonrpc: "2.0", id: req.id, result: answer(req) };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) }).catch(() => undefined);
  });
  return page;
}

async function connect(page: Page): Promise<void> {
  // a wallet used earlier in this page reconnects by itself
  const signedIn = page.getByText("Signed in as");
  if (await signedIn.waitFor({ timeout: 3000 }).then(() => true, () => false)) return;
  await page.getByRole("button", { name: /connect wallet|select wallet/i }).first().click();
  await page.getByText("Test Wallet").first().click();
  await page.waitForTimeout(1200);
}

/** Builds the static dashboard into packages/web/out the way the bots serve it; returns the build's last words when it fails. */
export function buildStatic(root: string): string | null {
  const r = spawnSync(process.platform === "win32" ? "npm.cmd" : "npm", ["run", "build:static", "-w", "@greenroom/web"], {
    cwd: root,
    encoding: "utf8",
    shell: process.platform === "win32",
    env: { ...process.env, NEXT_PUBLIC_BASE_PATH: BASE, NEXT_PUBLIC_RPC_URL: "https://api.devnet.solana.com", NEXT_PUBLIC_CLUSTER: "devnet", NEXT_PUBLIC_SIGNUP_URL: "https://signup.invalid/greenroom",
      // any valid address: the booking packs the platform-fee payee with each show (the test wallet never signs)
      NEXT_PUBLIC_PLATFORM_WALLET: "So11111111111111111111111111111111111111112",
    },
  });
  return r.status === 0 ? null : (r.stdout + r.stderr).slice(-400);
}

const JARGON = /\blamports?\b|\bbps\b|\bPDA\b|npm run|stack trace/i;
/** Values that leaked unformatted (case-sensitive so "Nantes" is fine). */
const BROKEN = /\bundefined\b|\bNaN\b|\[object Object\]|\bday 0\b/;

export async function runUiBot(root: string, opts: { build?: boolean; log?: (l: string) => void; shots?: string } = {}): Promise<UiCheck[]> {
  const log = opts.log ?? (() => undefined);
  const out = join(root, "packages/web/out");
  if (opts.build !== false) {
    log("building the static dashboard…");
    const failed = buildStatic(root);
    if (failed) return UI_CHECKS.map((c) => ({ ...c, ok: false, detail: `static build failed: ${failed}` }));
  }
  const { chromium } = await import("playwright");
  const server = await serve(out);
  const url = (p: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}${BASE}${p}`;
  const browser = await chromium.launch(process.env.UI_BOT_CHROMIUM ? { executablePath: process.env.UI_BOT_CHROMIUM } : {});
  if (opts.shots) mkdirSync(opts.shots, { recursive: true });
  /** Screenshots for a human or model reviewer (--shots <dir>). */
  const shot = async (page: Page, name: string) => {
    if (opts.shots) await page.screenshot({ path: join(opts.shots, `${name}.png`), fullPage: true });
  };
  const results = new Map<string, { ok: boolean; detail: string }>();
  const check = async (id: string, fn: () => Promise<string | null>) => {
    try {
      const problem = await fn();
      results.set(id, { ok: problem === null, detail: problem ?? "ok" });
    } catch (e) {
      results.set(id, { ok: false, detail: `threw: ${(e as Error).message.split("\n")[0].slice(0, 300)}` });
    }
    log(`${results.get(id)!.ok ? "ok  " : "FAIL"} ${id}: ${results.get(id)!.detail}`);
  };

  try {
    await check("ux-public-first", async () => {
      const page = await newPage(browser, { band: true, delay: 0 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await page.locator("h1").first().waitFor({ timeout: 5000 });
      const h1 = (await page.locator("h1").first().textContent()) ?? "";
      // the wallet button renders once the page is interactive (it reads the remembered wallet): wait for it
      await page.getByRole("button", { name: /connect wallet|select wallet/i }).filter({ visible: true }).first().waitFor({ timeout: 5000 }).catch(() => undefined);
      const connectBtn = await page.getByRole("button", { name: /connect wallet|select wallet/i }).filter({ visible: true }).count();
      const personal = await page.locator(".stats, .wallet-panel, .itinerary").count();
      const menu = await page.locator(".sidebar, .nav").filter({ visible: true }).count();
      // the questions and answers are reference, folded until opened: not part of the pitch's length
      const pitch = await page.locator(".landing section:not(.faq-section)").count();
      const notice = /demo version/i.test((await page.locator(".landing").textContent().catch(() => "")) ?? "");
      const centred = await page.locator("h1").first().evaluate((h) => {
        const r = h.getBoundingClientRect();
        return Math.abs(r.left + r.width / 2 - window.innerWidth / 2) < 40 && getComputedStyle(h).textAlign === "center";
      });
      const demo = await page.getByRole("link", { name: /explore as a band/i }).count();
      const explore = await page.locator(".hero-ctas a").count();
      const venueDemo = await page.locator(".hero-ctas").getByRole("link", { name: /explore as a venue/i }).count();
      const followX = await page.locator(".hero-follow").getByRole("link", { name: /follow us on x/i }).count();
      const connectCard = await page.locator(".connect-card").getByRole("button", { name: /connect your wallet/i }).count();
      // the email sign-up is the page's first ask: in the first screen, and a "Get updates" link in the bar
      const signupInView = await page
        .locator(".join-card form")
        .first()
        .evaluate((f) => f.getBoundingClientRect().bottom <= window.innerHeight)
        .catch(() => false);
      const barUpdates = await page.locator(".public-top").getByRole("link", { name: /get updates/i }).count();
      // the sign-up: the address goes out and the visitor is thanked
      let signup = "no sign-up form";
      if (await page.locator(".join-card form").count()) {
        // first a broken sheet (an HTML error page): the visitor must see an error, not "thanks"; then a working one
        let posted = "";
        let working = false;
        await page.route(/script\.google\.com|formspree|signup/, async (r) => {
          posted = r.request().postData() ?? "";
          if (working) await r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: '{"ok":true}' });
          else await r.fulfill({ status: 200, contentType: "text/html", headers: { "access-control-allow-origin": "*" }, body: "<html><body>Script error</body></html>" });
        });
        if (opts.shots) await page.waitForTimeout(3500); // the hero's chat plays in first
        await shot(page, "1-public");
        await page.getByLabel("Your email").first().fill("fan@example.com");
        await page.getByRole("button", { name: /get updates/i }).first().click();
        const warned = await page.locator(".join-card [role=alert]").waitFor({ timeout: 5000 }).then(() => true, () => false);
        const falseThanks = await page.getByText(/thanks/i).count();
        working = true;
        await page.getByRole("button", { name: /get updates/i }).first().click();
        const thanked = await page.getByText(/thanks/i).waitFor({ timeout: 5000 }).then(() => true, () => false);
        signup = !warned || falseThanks ? `a failed save showed ${falseThanks ? '"thanks"' : "no error"}` : thanked && posted.includes("fan%40example.com") ? "ok" : `sent "${posted}", thanked: ${thanked}`;
      }
      // the privacy policy under the form and in the footer, the Impressum in the footer
      const privacyUnderForm = await page.locator(".landing .join-legal").getByRole("link", { name: /privacy/i }).count();
      const footLegal = await page.locator(".landing-foot").getByRole("link", { name: /privacy|impressum/i }).count();
      // the same page on a phone: no sideways scrolling
      const phone = await newPage(browser, { band: true, delay: 0 }, 390);
      await phone.goto(url("/"), { waitUntil: "domcontentloaded" });
      await phone.locator(".landing").waitFor({ timeout: 5000 });
      if (opts.shots) await phone.waitForTimeout(3500);
      const over = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await shot(phone, "phone-public");
      await phone.close();
      await page.close();
      if (!connectBtn) return `no "Connect wallet" button on the first screen (h1: ${h1})`;
      if (connectBtn > 1) return `${connectBtn} connect buttons compete on the first screen`;
      if (personal) return `${personal} band-data blocks are visible before any wallet is connected`;
      if (menu) return "the app menu shows before a wallet connects or the demo is opened";
      if (pitch < 3 || pitch > 5) return `the pitch has ${pitch} sections (want 3 to 5: short, but enough to explain)`;
      if (!centred) return "the main heading is not centred";
      if (!notice) return "the first page does not say it is a demo version";
      if (!demo || !venueDemo || explore !== 2) return `the first page should offer exactly "Explore as a band" and "Explore as a venue" (${explore} buttons)`;
      if (!followX) return 'no "Follow us on X" under the explore buttons';
      if (!connectCard) return 'no "Connect your wallet" on the first page';
      if (!signupInView) return "the email sign-up is not on the first screen";
      if (!barUpdates) return 'no "Get updates" link in the top bar';
      if (signup !== "ok") return `the email sign-up does not work: ${signup}`;
      if (!privacyUnderForm || footLegal < 2) return `the privacy policy and Impressum are not linked (under the form: ${privacyUnderForm}, footer: ${footLegal})`;
      if (over > 1) return `the first page scrolls sideways on a phone (+${over}px)`;
      return null;
    });

    await check("ux-connect-shows-mine", async () => {
      const page = await newPage(browser, { band: true, delay: 0 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await connect(page);
      // connecting on the main page opens the wallet's own dashboard
      const toDashboard = await page.waitForURL(/\/dashboard\/?$/, { timeout: 8000 }).then(() => true, () => false);
      await page.locator(".wallet-panel").waitFor({ timeout: 8000 });
      const panel = (await page.locator(".wallet-panel").textContent()) ?? "";
      const h1 = (await page.locator("h1").first().textContent()) ?? "";
      // innerText applies CSS text-transform: an upper-cased address is a different address
      const button = await page.locator(".wallet-adapter-button-trigger").first().innerText();
      // the email sign-up follows the visitor into the app
      const appSignup = await page.locator(".app-join").getByLabel("Your email").filter({ visible: true }).count();
      await shot(page, "2-connected");
      // with a wallet connected the logo still leads to the main page, and back
      await page.locator(".sidebar .brand").click();
      const home = await page.locator(".landing").waitFor({ timeout: 8000 }).then(() => true, () => false);
      const back = await page.getByRole("link", { name: /your dashboard/i }).count();
      // disconnecting from the wallet menu on the dashboard: the wallet's pages are gone, the main page is back
      await page.goto(url("/dashboard/"), { waitUntil: "domcontentloaded" });
      await page.locator(".wallet-panel").waitFor({ timeout: 8000 }).catch(() => undefined);
      await page.locator(".topbar .wallet-adapter-button-trigger").first().click();
      await page.getByText(/^disconnect$/i).first().click();
      const leftForHome = await page.waitForURL((u) => u.pathname.replace(/\/$/, "").endsWith("/Solana"), { timeout: 8000 }).then(() => true, () => false);
      const connectAgain = await page.locator(".public-top").getByRole("button", { name: /connect wallet/i }).waitFor({ timeout: 8000 }).then(() => true, () => false);
      await page.close();
      if (!toDashboard) return "connecting a wallet on the main page does not open its dashboard";
      if (!leftForHome || !connectAgain) return `disconnecting does not leave the wallet's pages (main page: ${leftForHome}, connect button: ${connectAgain})`;
      if (!home || !back) return `with a wallet connected the logo does not lead to the main page and back (landing: ${home}, way back: ${back})`;
      if (!panel.includes(ADDRESS.slice(0, 6))) return `the wallet panel does not show the connected address (${panel.slice(0, 80)})`;
      if (!/Son of a Pigeon/.test(h1)) return `the heading does not name the wallet's band (h1: ${h1})`;
      if (!button.includes(ADDRESS.slice(0, 4))) return `the wallet button changes the address's case ("${button}")`;
      if (!appSignup) return "with a wallet connected there is no email sign-up on the dashboard";
      return null;
    });

    // the wallet itself: a mock Phantom registered through the Wallet Standard (qa/src/wallet-bot.ts, qa/src/mock-phantom.ts)
    const wallet = async (ids: string[]) => {
      const { SCENARIOS } = await import("./wallet-bot.ts");
      for (const id of ids) {
        const problem = await SCENARIOS.find((s) => s.id === id)!.run({ browser, url, shot, newPage, address: ADDRESS, base: BASE });
        if (problem) return `${id}: ${problem}`;
      }
      return null;
    };
    await check("ux-wallet-connect", () => wallet(["a-slow-approval", "d-reject", "e-hung-wallet"]));
    await check("ux-wallet-session", () => wallet(["f-reload", "g-disconnect", "h-account-switch"]));

    await check("ux-demo-separate", async () => {
      // a band's wallet, connected: the demo shows the demo band, then one click back to the wallet's band
      const page = await newPage(browser, { band: true, delay: 0 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await connect(page);
      const own = await page.locator("h1", { hasText: "Son of a Pigeon" }).waitFor({ timeout: 8000 }).then(() => true, () => false);
      // from the main page, as a visitor with a wallet would
      await page.goto(url("/home/"), { waitUntil: "domcontentloaded" });
      const explore = page.locator(".hero-ctas").getByRole("link", { name: /explore as a band/i });
      const offered = await explore.waitFor({ timeout: 8000 }).then(() => true, () => false);
      if (offered) await explore.click();
      else await page.goto(url("/demo/"), { waitUntil: "domcontentloaded" });
      const banner = await page.locator(".demo-banner").waitFor({ timeout: 8000 }).then(() => true, () => false);
      await page.locator(".band-hero h1").first().waitFor({ timeout: 8000 }).catch(() => undefined);
      const demoHeading = ((await page.locator(".band-hero h1").first().textContent().catch(() => "")) ?? "").trim();
      const asksConnect = await page.locator(".welcome").count();
      await shot(page, "2c-demo-with-wallet");
      // a reload keeps the demo open while the wallet reconnects
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator(".band-hero h1").first().waitFor({ timeout: 8000 }).catch(() => undefined);
      const afterReload = ((await page.locator(".band-hero h1").first().textContent().catch(() => "")) ?? "").trim();
      // the wallet reconnects after the reload: its band's name for the way back comes with it
      const back = page.locator(".demo-banner").getByRole("button", { name: /back to your band/i });
      const backOffered = await back.waitFor({ timeout: 8000 }).then(() => 1, () => 0);
      if (backOffered) await back.click();
      const home = await page.locator("h1", { hasText: "Son of a Pigeon" }).waitFor({ timeout: 8000 }).then(() => true, () => false);
      const bannerGone = (await page.locator(".demo-banner").count()) === 0;
      await page.close();
      // no wallet yet: the demo's connect banner opens the wallet's own band and leaves the demo
      const visitor = await newPage(browser, { band: true, delay: 0 });
      await visitor.goto(url("/demo/"), { waitUntil: "domcontentloaded" });
      const bannerButton = visitor.locator(".connect-banner").getByRole("button", { name: /connect wallet/i });
      const offersConnect = await bannerButton.waitFor({ timeout: 8000 }).then(() => true, () => false);
      if (offersConnect) {
        await bannerButton.click();
        await visitor.getByText("Test Wallet").first().click();
      }
      const ownAfterConnect = await visitor.locator("h1", { hasText: "Son of a Pigeon" }).waitFor({ timeout: 8000 }).then(() => true, () => false);
      const demoLeft = (await visitor.locator(".demo-banner").count()) === 0;
      await shot(visitor, "2d-connected-from-demo");
      await visitor.close();
      // a new wallet (no band, no venue yet): the demo, not the setup
      const fresh = await newPage(browser, { band: false, delay: 0 });
      await fresh.goto(url("/"), { waitUntil: "domcontentloaded" });
      await connect(fresh);
      await fresh.waitForURL(/\/setup\/?$/, { timeout: 8000 }).catch(() => undefined);
      await fresh.goto(url("/demo/"), { waitUntil: "domcontentloaded" });
      const freshBanner = await fresh.locator(".demo-banner").waitFor({ timeout: 8000 }).then(() => true, () => false);
      await fresh.waitForTimeout(1500);
      const freshUrl = fresh.url();
      const freshBack = await fresh.locator(".demo-banner").getByRole("button", { name: /back to your wallet/i }).waitFor({ timeout: 8000 }).then(() => 1, () => 0);
      await fresh.close();
      if (!own) return "the connected wallet's band did not open first";
      if (!offered) return "with a wallet connected the main page offers no way into the demo band";
      if (!banner || asksConnect) return `with a wallet connected the demo did not open (banner: ${banner}, connect screen: ${asksConnect})`;
      if (!demoHeading || /Son of a Pigeon/.test(demoHeading)) return `with a wallet connected the demo shows "${demoHeading}" instead of the demo band`;
      if (afterReload !== demoHeading) return `a reload with the wallet connected leaves the demo ("${afterReload}")`;
      if (!backOffered || !home || !bannerGone) return `no one-click way back to the wallet's band (button: ${backOffered}, band: ${home}, banner gone: ${bannerGone})`;
      if (!offersConnect) return "the demo has no connect-wallet banner";
      if (!ownAfterConnect || !demoLeft) return `connecting from the demo's banner does not open the wallet's own band (band: ${ownAfterConnect}, demo left: ${demoLeft})`;
      if (!freshBanner || /\/setup\/?$/.test(freshUrl)) return `a new wallet is sent to its setup instead of the demo (${freshUrl})`;
      if (!freshBack) return "a new wallet in the demo has no way back to its own setup";
      return null;
    });

    await check("ux-new-wallet-setup", async () => {
      const page = await newPage(browser, { band: false, delay: 0 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await connect(page);
      const landed = await page.waitForURL(/\/setup\/?$/, { timeout: 8000 }).then(() => true, () => false);
      // first question: artist or venue; each leads to its own form, with a way back
      const asked = await page.getByRole("button", { name: /i run a venue/i }).waitFor({ timeout: 8000 }).then(() => true, () => false);
      await shot(page, "2b-new-wallet-role");
      let venueForm = false;
      if (asked) {
        await page.getByRole("button", { name: /i run a venue/i }).click();
        venueForm = await page.getByRole("heading", { name: /set up your venue/i }).waitFor({ timeout: 8000 }).then(() => true, () => false);
        await page.getByRole("button", { name: /^back$/i }).click();
        await page.getByRole("button", { name: /artist or a band/i }).click();
      }
      const form = await page.getByRole("heading", { name: /set up your band/i }).waitFor({ timeout: 8000 }).then(() => true, () => false);
      await shot(page, "2b-new-wallet-setup");
      // every band page sends it back to the setup until the band exists
      const missed: string[] = [];
      for (const p of ["/approvals/", "/feed/", "/band/", "/tour/new/"]) {
        await page.goto(url(p), { waitUntil: "domcontentloaded" });
        if (!(await page.waitForURL(/\/setup\/?$/, { timeout: 8000 }).then(() => true, () => false))) missed.push(p);
      }
      // a fan's wallet has no band either: a show page stays open to it
      await page.goto(url("/show/?address=11111111111111111111111111111111"), { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1500);
      const fan = !/\/setup\/?$/.test(page.url());
      await page.close();
      if (!landed) return "connecting a wallet with no band profile does not open the band setup page";
      if (!asked) return "the setup page does not first ask whether the wallet is an artist or a venue";
      if (!venueForm) return "choosing venue does not show the venue form";
      if (!form) return "choosing artist does not show the band form";
      if (missed.length) return `band pages that do not send a wallet without a band to the setup: ${missed.join(", ")}`;
      if (!fan) return "a show page sends a fan's wallet to the band setup";
      return null;
    });

    await check("ux-next-step", async () => {
      const page = await newPage(browser, { band: true, delay: 0 });
      await page.goto(url("/dashboard/"), { waitUntil: "domcontentloaded" });
      await connect(page);
      const cta = page.getByRole("link", { name: /create your first tour/i });
      await cta.first().waitFor({ timeout: 8000 });
      const primaries = await page.locator(".btn.primary:visible").count();
      await page.close();
      return primaries > 2 ? `${primaries} primary buttons compete for attention on the empty dashboard` : null;
    });

    await check("ux-create-tour", async () => {
      const page = await newPage(browser, { band: true, delay: 0 });
      await page.goto(url("/dashboard/"), { waitUntil: "domcontentloaded" });
      await connect(page);
      await page.getByRole("link", { name: /create your first tour/i }).last().click();
      await page.locator("section.question").first().waitFor({ timeout: 8000 });
      const questions = await page.locator("section.question").count();
      const primaries = await page.locator(".btn.primary:visible").count();
      await shot(page, "3-questions");
      await page.getByRole("button", { name: "1,000" }).click();
      await page.getByRole("button", { name: "€30" }).click();
      await page.getByRole("button", { name: /^14 days/ }).click();
      await page.getByRole("button", { name: /plan my tour/i }).click();
      await page.getByRole("button", { name: /book this tour/i }).waitFor({ timeout: 20_000 });
      const stops = await page.locator(".itinerary .stop").count();
      const money = await page.locator(".money").count();
      const fee = /Greenroom fee/.test((await page.locator(".money").first().textContent()) ?? "");
      const homeLine = (await page.locator("#your-route").textContent())?.includes("Home from") ?? false;
      await shot(page, "4-route-preview");
      // the band can rearrange the route: move the second stop later and see the comparison
      const before = (await page.locator(".itinerary .stop .city").allTextContents()).join(" → ");
      await page.getByRole("button", { name: /later$/ }).nth(1).click();
      const after = (await page.locator(".itinerary .stop .city").allTextContents()).join(" → ");
      const compared = (await page.locator("#your-route").textContent())?.includes("Your order") ?? false;
      // Book: the tour is packed into transactions and handed to the wallet (the test wallet refuses to sign)
      await page.getByRole("button", { name: /book this tour/i }).click();
      const alert = page.locator("#book-status [role=alert]");
      const bookError = await alert.textContent({ timeout: 15_000 }).catch(() => "no answer");
      // the answer sits right under the button, not somewhere up the page
      const gap = await page
        .evaluate(() => {
          const b = Array.from(document.querySelectorAll("button")).find((x) => /book this tour/i.test(x.textContent ?? ""));
          const a = document.querySelector("#book-status [role=alert]");
          return b && a ? a.getBoundingClientRect().top - b.getBoundingClientRect().bottom : 9999;
        })
        .catch(() => 9999);
      await page.close();
      if (questions !== 4) return `${questions} questions instead of 4`;
      if (primaries !== 1) return `${primaries} primary buttons on the questions step (want exactly one: Plan my tour)`;
      if (stops < 2) return `the route preview shows ${stops} stops`;
      if (!money) return "the route preview does not say what the tour earns or risks";
      if (!fee) return "the route preview does not show the 10% Greenroom fee";
      if (!homeLine) return "the route preview does not say how far the last stop is from home";
      if (before === after || !compared) return `moving a stop does not change the route or compare it (${before} / ${after})`;
      if (!/cannot sign|cancelled/i.test(bookError ?? "")) return `booking did not reach the wallet: ${bookError}`;
      if (gap < 0 || gap > 200) return `the booking answer is ${Math.round(gap)} px away from the Book button`;
      return null;
    });

    await check("ux-booked-tour", async () => {
      const page = await newPage(browser, { band: true, tour: true, delay: 0 });
      await page.goto(url("/dashboard/"), { waitUntil: "domcontentloaded" });
      await connect(page);
      await page.locator(".itinerary .stop").first().waitFor({ timeout: 10_000 });
      await page.waitForTimeout(1500);
      const main = (await page.locator("main").textContent()) ?? "";
      await shot(page, "7-booked-dashboard");
      // the band's own show page: its city, and what it means for the band (not a fan's buy box)
      await page.locator(".itinerary a", { hasText: "Berlin" }).first().click();
      await page.locator("h1").first().waitFor({ timeout: 8000 });
      await page.waitForTimeout(2000);
      const showH1 = (await page.locator("h1").first().textContent()) ?? "";
      const showText = (await page.locator("main").textContent()) ?? "";
      await shot(page, "8-own-show");
      await page.goto(url("/feed/"), { waitUntil: "domcontentloaded" });
      await connect(page);
      await page.waitForTimeout(1500);
      const feed = (await page.locator("main").textContent()) ?? "";
      await page.close();
      const days = [...main.matchAll(/Day (\d+)/g)].map((m) => Number(m[1]));
      if (!days.includes(1) || !days.includes(3) || !days.includes(6)) return `planned days 1, 3, 6 not shown (saw ${[...new Set(days)].join(", ") || "none"})`;
      if (days.some((d) => d > 31)) return `impossible day numbers: ${days.filter((d) => d > 31).slice(0, 3).join(", ")}`;
      if (!/booked by you/.test(main)) return "the band's own tour is not labelled as booked by the band";
      if (/auto-pilot|Recorded run/i.test(main)) return "the band's own tour is labelled as auto-pilot or a recording";
      if (!/wait for their venue/.test(main)) return "nothing says the Leipzig show is waiting for its venue";
      if (/demo band/i.test(feed)) return "Activity shows the demo band to a connected band";
      if (!/Fans so far/.test(main) || !/€\d/.test(main)) return "the band's own tour is not shown in fans and euros";
      if (!/Berlin/.test(showH1)) return `the band's own show page does not name its city (h1: ${showH1})`;
      if (!/Your show/.test(showText) || /Buy \d/.test(showText)) return "the band's own show page shows a fan's buy box instead of what the show means for the band";
      // the same dashboard at phone width
      const phone = await newPage(browser, { band: true, tour: true, delay: 0 }, 390);
      await phone.goto(url("/dashboard/"), { waitUntil: "domcontentloaded" });
      await connect(phone);
      await phone.locator(".itinerary .stop").first().waitFor({ timeout: 10_000 });
      const over = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await shot(phone, "phone-booked-dashboard");
      await phone.close();
      if (over > 1) return `the booked dashboard scrolls sideways on a phone (+${over}px)`;
      return null;
    });

    await check("ux-fast-paint", async () => {
      const slow: string[] = [];
      for (const p of PAGES) {
        const page = await newPage(browser, { band: true, delay: 4000 });
        const t0 = Date.now();
        await page.goto(url(p), { waitUntil: "domcontentloaded" });
        await page.locator("h1").first().waitFor({ timeout: 10_000 });
        const ms = Date.now() - t0;
        if (ms > 1500) slow.push(`${p} ${ms} ms`);
        await page.close();
      }
      return slow.length ? `slow first heading: ${slow.join(", ")}` : null;
    });

    await check("ux-phone-width", async () => {
      const wide: string[] = [];
      for (const p of PAGES) {
        // a connected band with a booked tour: the pages a band actually uses on a phone
        const page = await newPage(browser, { band: true, tour: true, delay: 0 }, 390);
        await page.goto(url(p), { waitUntil: "domcontentloaded" });
        if (WALLET_PAGE(p)) await connect(page);
        await page.waitForTimeout(1500);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        // a clipped page (overflow-x: clip) never scrolls, so the header's own controls are measured too
        const clipped = await page.evaluate(() =>
          Array.from(document.querySelectorAll(".public-top a, .public-top button, .public-top select, .topbar a, .topbar button, .topbar select"))
            .filter((el) => (el as HTMLElement).offsetParent !== null && !el.closest("nav"))
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.left < -1 || r.right > window.innerWidth + 1;
            })
            .map((el) => ((el.textContent ?? "").trim() || el.getAttribute("aria-label") || el.tagName.toLowerCase()).slice(0, 24)),
        );
        await shot(page, `phone${p.replace(/\//g, "-").replace(/-$/, "") || "-home"}`);
        if (over > 1) wide.push(`${p} +${over}px`);
        if (clipped.length) wide.push(`${p} header cut off: ${clipped.join(", ")}`);
        await page.close();
      }
      return wide.length ? `pages scroll sideways: ${wide.join(", ")}` : null;
    });

    await check("ux-names", async () => {
      const missing: string[] = [];
      for (const p of PAGES) {
        const page = await newPage(browser, { band: true, delay: 0 });
        await page.goto(url(p), { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(1200);
        const bad = await page.evaluate(() => {
          const out: string[] = [];
          for (const el of Array.from(document.querySelectorAll("button, a[href], input, select, textarea"))) {
            const h = el as HTMLElement;
            if (h.offsetParent === null && h.tagName !== "INPUT") continue;
            const labelled = h.getAttribute("aria-label") || h.getAttribute("title") || (h.id && document.querySelector(`label[for="${h.id}"]`)) || h.closest("label");
            const text = (h.textContent ?? "").trim() || (h as HTMLInputElement).placeholder;
            if (!labelled && !text) out.push(`${h.tagName.toLowerCase()}.${h.className}`.slice(0, 60));
          }
          return out;
        });
        if (bad.length) missing.push(`${p}: ${bad.slice(0, 3).join(", ")}`);
        await page.close();
      }
      return missing.length ? `unnamed controls: ${missing.join(" | ")}` : null;
    });

    await check("ux-headings-nav", async () => {
      const problems: string[] = [];
      for (const p of PAGES) {
        const page = await newPage(browser, { band: true, delay: 0 });
        await page.goto(url(p), { waitUntil: "domcontentloaded" });
        if (WALLET_PAGE(p)) await connect(page);
        await page.waitForTimeout(800);
        const h1s = await page.locator("h1:visible").count();
        const active = await page.locator(".nav a.active").count();
        if (h1s !== 1) problems.push(`${p}: ${h1s} main headings`);
        // the wizards sit outside the menu; the main page and the legal pages are public pages without it
        if (!["/", "/tour/new/", "/agents/new/", "/privacy/", "/impressum/", "/faq/"].includes(p) && active !== 1) problems.push(`${p}: ${active} nav items marked current`);
        await page.close();
      }
      return problems.length ? problems.join("; ") : null;
    });

    await check("ux-plain-language", async () => {
      const found: string[] = [];
      for (const p of ["/dashboard/", "/tour/new/", "/approvals/", "/feed/", "/funds/"]) {
        const page = await newPage(browser, { band: true, delay: 0 });
        await page.goto(url(p), { waitUntil: "domcontentloaded" });
        await connect(page);
        await page.waitForTimeout(1200);
        // textContent, not innerText: closed groups count too
        const text = (await page.locator("main").textContent()) ?? "";
        const m = JARGON.exec(text) ?? BROKEN.exec(text);
        if (m) found.push(`${p}: "${text.slice(Math.max(0, m.index - 30), m.index + 30).replace(/\s+/g, " ")}"`);
        await page.close();
      }
      return found.length ? `jargon on band pages: ${found.join(" | ")}` : null;
    });

    await check("ux-shared-controls", async () => {
      const odd: string[] = [];
      for (const p of PAGES) {
        const page = await newPage(browser, { band: true, delay: 0 });
        await page.goto(url(p), { waitUntil: "domcontentloaded" });
        await page.waitForTimeout(1200);
        const bad = await page.evaluate(() =>
          Array.from(document.querySelectorAll("button"))
            .filter((b) => !/(^|\s)(btn|chip|choice|icon-btn|link-btn|tile|wallet-adapter)/.test(b.className) && !b.closest(".wallet-adapter-modal, nextjs-portal"))
            .map((b) => `"${(b.textContent ?? "").trim().slice(0, 20)}" .${b.className || "(no class)"}`)
        );
        if (bad.length) odd.push(`${p}: ${bad.slice(0, 3).join(", ")}`);
        await page.close();
      }
      return odd.length ? `one-off buttons: ${odd.join(" | ")}` : null;
    });

    await check("ux-activity-grouped", async () => {
      // Activity is a band page: look at the demo band's
      const page = await newPage(browser, { band: false, delay: 0 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await page.locator(".hero-ctas").getByRole("link", { name: /explore as a band/i }).click();
      // the link opens /demo/, which switches the demo on: wait until it has
      await page.locator(".demo-banner").waitFor({ timeout: 8000 });
      await page.goto(url("/feed/"), { waitUntil: "domcontentloaded" });
      await page.locator(".agent-feed .phase").first().waitFor({ timeout: 8000 });
      const phases = await page.locator(".agent-feed .phase").count();
      const visible = await page.locator(".agent-feed .msg:visible").count();
      const chips = await page.locator(".agent-feed [role=tab]").count();
      const named = await page.locator(".agent-feed .msg-head b").count();
      await shot(page, "5-agent-feed");
      await page.close();
      if (phases < 3) return `only ${phases} phases in the agent feed`;
      if (visible > 4 * phases + 2) return `${visible} messages show at first; each phase should start with its latest few`;
      if (named < visible) return "some messages do not say who is speaking";
      if (chips < 3) return "no way to filter by who is speaking";
      return null;
    });

    await check("ux-agent-venue", async () => {
      const page = await newPage(browser, { band: false, delay: 0 });
      // a venue agent: who it works for, then Create (the rest has defaults)
      await page.goto(url("/agents/new/"), { waitUntil: "domcontentloaded" });
      let clicks = 0;
      await page.getByRole("button", { name: /^a venue/i }).click();
      clicks++;
      // its name ends with the venue it works for: a visitor names the venue first
      await page.getByLabel("Your venue's name").fill("Club Test");
      const suffixShown = /_ClubTest/.test((await page.locator(".name-field").textContent()) ?? "");
      await page.getByRole("button", { name: /create agent/i }).click();
      clicks++;
      const answered = await page.locator(".inbox li").first().waitFor({ timeout: 8000 }).then(() => page.locator(".inbox li").count(), () => 0);
      const offered = await page.locator(".inbox li.yes").count();
      // then: get it live by email
      const live = await page.locator(".agent-live").getByLabel("Your email").count();
      await shot(page, "10-agent-created");
      await page.goto(url("/agents/"), { waitUntil: "domcontentloaded" });
      const listed = await page.locator(".agent-card").first().waitFor({ timeout: 5000 }).then(() => page.locator(".agent-card").count(), () => 0);
      // the venue demo: public, its agent's inbox, the devnet night and its split
      await page.goto(url("/venue-demo/"), { waitUntil: "domcontentloaded" });
      const venue = await page.locator(".split-list li").first().waitFor({ timeout: 8000 }).then(() => true, () => false);
      const banner = /live demo/i.test((await page.locator(".demo-banner").textContent().catch(() => "")) ?? "");
      const inbox = await page.locator(".inbox li").count();
      const story = await page.locator(".venue-story li").count();
      // the venue demo is an app of its own: a menu with its nights, its funds and its agent
      const venueNav = (await page.locator(".sidebar .nav a").allTextContents()).map((t) => t.trim());
      const weekends = await page.locator(".week-grid .night.offered").count();
      const smart = /stage for\s+smaller artists/i.test((await page.locator(".smart-agent").textContent().catch(() => "")) ?? "");
      await shot(page, "11-venue-demo");
      await page.goto(url("/venue-demo/nights/"), { waitUntil: "domcontentloaded" });
      await page.locator(".week-grid .night.offered").first().waitFor({ timeout: 8000 }).catch(() => undefined);
      // the agent's calendar is not a metronome: the gaps between booked nights vary
      const gaps = await page
        .locator(".week-grid .night")
        .evaluateAll((els) => {
          const idx = els.map((e, i) => (e.classList.contains("offered") ? i : -1)).filter((i) => i >= 0);
          return [...new Set(idx.slice(1).map((v, i) => v - idx[i]))].length;
        })
        .catch(() => 0);
      await page.goto(url("/venue-demo/agent/"), { waitUntil: "domcontentloaded" });
      const venueSuffix = await page.locator(".name-field .suffix").textContent({ timeout: 8000 }).catch(() => "");
      await page.close();
      if (!answered || !offered) return `the new venue agent did not answer its first requests (${answered} answers, ${offered} offers)`;
      if (!suffixShown) return "the agent's name does not end with the venue it works for";
      if (!live) return "a new agent does not lead to the email sign-up to get it live";
      if (clicks > 4) return `${clicks} clicks to make an agent`;
      if (!listed) return "the new agent is not listed on Your agents";
      if (!banner) return "the venue demo does not say it is a live demo";
      if (!venue || story < 3) return `the venue demo does not show the night signed on Solana and how it was agreed (split: ${venue}, story: ${story})`;
      if (!inbox) return "the venue demo does not show its agent's inbox";
      if (!["Dashboard", "Nights", "Funds", "Your agent"].every((n) => venueNav.includes(n))) return `the venue demo menu is ${venueNav.join(", ") || "missing"}`;
      if (!weekends || gaps < 2) return `the venue's calendar is empty or regular (${weekends} nights offered, ${gaps} different gaps)`;
      if (!smart) return "the venue demo does not say its agent books for profit and still gives smaller artists a stage";
      if (!/_TanteJu$/i.test((venueSuffix ?? "").trim())) return `the demo venue's agent name does not end with the venue ("${venueSuffix}")`;
      return null;
    });

    await check("ux-funds", async () => {
      // the band demo: Funds in its menu, its payouts, a withdraw that says it is the demo's money
      const page = await newPage(browser, { band: false, delay: 0 });
      await page.goto(url("/demo/"), { waitUntil: "domcontentloaded" });
      await page.locator(".demo-banner").waitFor({ timeout: 8000 });
      const inMenu = await page.locator(".sidebar .nav a", { hasText: /^Funds$/ }).count();
      await page.locator(".sidebar .nav a", { hasText: /^Funds$/ }).first().click();
      const rows = await page.locator(".table tbody tr").first().waitFor({ timeout: 8000 }).then(() => page.locator(".table tbody tr").count(), () => 0);
      const bank = await page.locator(".withdraw input[type=radio][disabled]").count();
      await page.getByLabel("Solana wallet address").fill("not an address");
      const refused = await page.getByText(/not a Solana wallet address/i).first().isVisible().catch(() => false);
      await page.getByLabel("Solana wallet address").fill(ADDRESS);
      await page.getByRole("button", { name: /^withdraw$/i }).click();
      const simulated = /nothing was sent/i.test((await page.locator(".withdraw [role=status]").textContent({ timeout: 5000 }).catch(() => "")) ?? "");
      await shot(page, "13-funds-demo");
      // the venue demo's funds
      await page.goto(url("/venue-demo/funds/"), { waitUntil: "domcontentloaded" });
      const venueRows = await page.locator(".table tbody tr").first().waitFor({ timeout: 8000 }).then(() => page.locator(".table tbody tr").count(), () => 0);
      await page.close();
      // a band's own wallet: what it holds, and a real withdraw form
      const own = await newPage(browser, { band: true, tour: true, delay: 0 });
      await own.goto(url("/funds/"), { waitUntil: "domcontentloaded" });
      await connect(own);
      const holds = /In your wallet/.test((await own.locator(".stats").textContent({ timeout: 8000 }).catch(() => "")) ?? "");
      const amount = await own.getByLabel(/amount in sol/i).count();
      await own.close();
      if (!inMenu) return "the band demo's menu has no Funds";
      if (!rows) return "Funds shows no payouts for the demo band's played shows";
      if (!bank) return "Funds does not name withdrawing to a bank account as coming";
      if (!refused) return "Funds accepts an address that is not a Solana wallet";
      if (!simulated) return "the demo's withdraw does not say that nothing was sent";
      if (!venueRows) return "the venue demo's Funds shows no payout";
      if (!holds || !amount) return `a band's own Funds does not show its wallet and an amount to send (wallet: ${holds}, amount: ${amount})`;
      return null;
    });

    await check("ux-reorganize", async () => {
      // the demo band lost two dates (both shows and their smaller rooms missed the target)
      const page = await newPage(browser, { band: false, delay: 0 });
      await page.goto(url("/demo/"), { waitUntil: "domcontentloaded" });
      const cta = page.locator(".attention").getByRole("link", { name: /reorganize the tour/i });
      const offered = await cta.waitFor({ timeout: 8000 }).then(() => true, () => false);
      if (offered) await cta.click();
      else await page.goto(url("/tour/reorganize/"), { waitUntil: "domcontentloaded" });
      await page.locator("h1", { hasText: /reorganize/i }).waitFor({ timeout: 8000 }).catch(() => undefined);
      const heading = (await page.locator("h1").first().textContent({ timeout: 8000 }).catch(() => "")) ?? "";
      const dates = await page.locator(".reorg-date").first().waitFor({ timeout: 8000 }).then(() => page.locator(".reorg-date").count(), () => 0);
      const rec = await page.locator(".recommend").count();
      const options = await page.locator(".reorg-date .option").count();
      const drops = await page.locator(".reorg-date .option", { hasText: /drop this date/i }).count();
      const radios = await page.locator(".reorg-date input[type=radio]").count();
      // picking another way changes the route before anything is booked
      const before = ((await page.locator(".section-title .small").first().textContent()) ?? "").trim();
      // a date that has a way to keep it (its pick is not already "drop")
      await page
        .locator(".reorg-date")
        .filter({ has: page.locator(".option", { hasNotText: /drop this date/i }) })
        .first()
        .locator(".option", { hasText: /drop this date/i })
        .click();
      const after = ((await page.locator(".section-title .small").first().textContent()) ?? "").trim();
      const map = await page.locator(".split svg").count();
      const book = page.getByRole("button", { name: /book .*replacement|nothing to book/i });
      const bookDisabled = await book.isDisabled().catch(() => false);
      await shot(page, "12-reorganize");
      await page.close();
      if (!offered) return "the demo dashboard does not offer to reorganize the tour after its cancelled dates";
      if (!/reorganize/i.test(heading)) return `the reorganize page says "${heading}"`;
      if (dates < 1 || drops !== dates) return `the lost dates are not listed with a way to drop each (${dates} dates, ${drops} drop choices)`;
      if (options <= drops || radios !== options) return `no way to keep a lost date (${options} choices, ${radios} radios)`;
      if (!rec) return "no recommendation on top";
      if (before === after) return `choosing to drop a date does not change the new route ("${before}")`;
      if (!map) return "the new route is not shown on a map";
      if (!bookDisabled) return "the demo band can book replacements";
      return null;
    });

    await check("ux-guest-path", async () => {
      const page = await newPage(browser, { band: false, delay: 0 });
      await page.goto(url("/"), { waitUntil: "domcontentloaded" });
      await page.locator(".hero-ctas").getByRole("link", { name: /explore as a band/i }).click();
      await page.locator(".stats, .card").first().waitFor({ timeout: 8000 });
      const h1 = (await page.locator("h1").first().textContent()) ?? "";
      const banner = /live demo/i.test((await page.locator(".demo-banner").textContent().catch(() => "")) ?? "");
      // the demo never stands in front of a wallet prompt; its one offer to connect is the banner
      const askWallet = await page.locator("main > :not(.connect-banner)").getByRole("button", { name: /connect wallet|select wallet/i }).filter({ visible: true }).count();
      const connectBanner = await page.locator(".connect-banner").getByRole("button", { name: /connect wallet/i }).filter({ visible: true }).count();
      // prices follow the currency switch: the band's share in euros, then dollars, SOL and bitcoin
      const shareStat = page.locator(".stat", { hasText: /your share/i }).first().locator(".value");
      const shares: string[] = [];
      // a menu, not a row of buttons
      const menu = page.locator(".demo-banner .currency-switch select");
      for (const c of ["EUR", "USD", "SOL", "BTC"]) {
        await menu.selectOption(c);
        await page.waitForTimeout(300);
        shares.push(((await shareStat.textContent()) ?? "").trim());
      }
      await menu.selectOption("EUR");
      const currencies = /^€/.test(shares[0]) && /^\$/.test(shares[1]) && / SOL$/.test(shares[2]) && / BTC$/.test(shares[3]);
      // the email sign-up is right there in the demo, on a phone too
      const demoSignup = await page.locator(".app-join").getByLabel("Your email").filter({ visible: true }).count();
      await page.setViewportSize({ width: 390, height: 844 });
      const phoneSignup = await page.locator(".app-join").getByLabel("Your email").filter({ visible: true }).count();
      await shot(page, "phone-demo");
      await page.setViewportSize({ width: 1280, height: 900 });
      // the logo: back to the main page, and from there back into the demo
      await page.locator(".sidebar .brand").click();
      const home = await page.locator(".landing").waitFor({ timeout: 8000 }).then(() => true, () => false);
      const back = await page.getByRole("link", { name: /explore as a band/i }).count();
      await page.goto(url("/venues/"), { waitUntil: "domcontentloaded" });
      // country → city → rooms, one tap each
      const venues = await (async () => {
        await page.locator(".tile").first().waitFor({ timeout: 8000 });
        await page.locator(".tile", { hasText: "Germany" }).click();
        await page.locator(".tile", { hasText: "Berlin" }).click();
        await page.locator(".city-card").first().waitFor({ timeout: 8000 });
        await shot(page, "9-venues-city");
        return true;
      })().catch(() => false);
      await page.goto(url("/planner/"), { waitUntil: "domcontentloaded" });
      const planner = (await page.locator("h1").first().textContent()) ?? "";
      // a visitor who goes to plan a tour (e.g. from a new agent) learns what it takes, not the pitch again
      const visitor = await newPage(browser, { band: false, delay: 0 });
      await visitor.goto(url("/tour/new/"), { waitUntil: "domcontentloaded" });
      const planHeading = await visitor.locator("h1").first().textContent({ timeout: 8000 }).catch(() => "");
      const planAsDemo = await visitor
        .getByRole("button", { name: /plan as the demo band/i })
        .waitFor({ timeout: 8000 })
        .then(() => 1, () => 0);
      // the demo has an address of its own: /demo/ in a fresh tab opens it
      await visitor.goto(url("/demo/"), { waitUntil: "domcontentloaded" });
      const demoLink = await visitor.locator(".demo-banner").waitFor({ timeout: 8000 }).then(() => true, () => false);
      // the legal pages, for everyone
      await visitor.goto(url("/privacy/"), { waitUntil: "domcontentloaded" });
      const privacy = await visitor.locator("h1").first().textContent({ timeout: 8000 }).catch(() => "");
      await visitor.goto(url("/impressum/"), { waitUntil: "domcontentloaded" });
      const impressum = await visitor.locator("h1").first().textContent({ timeout: 8000 }).catch(() => "");
      // questions and answers: every answer in the page and in the FAQPage data search engines read
      await visitor.goto(url("/faq/"), { waitUntil: "domcontentloaded" });
      const faqItems = await visitor.locator(".faq-item").first().waitFor({ timeout: 8000 }).then(() => visitor.locator(".faq-item").count(), () => 0);
      const jsonLd = (await visitor.locator('script[type="application/ld+json"]').allTextContents().catch(() => [])).map((t) => JSON.parse(t) as { "@type"?: string; mainEntity?: unknown[]; sameAs?: string[] });
      const faqData = jsonLd.find((d) => d["@type"] === "FAQPage") ?? {};
      // news on X: linked from the page and named as the brand's account for search engines
      const follow = await visitor.locator('a[href="https://x.com/GreenRoomTours"]').count();
      // /home/ is the main page for everyone (this visitor already opened the demo, where / is the demo band)
      await visitor.goto(url("/home/"), { waitUntil: "domcontentloaded" });
      const heroFollow = await visitor.locator(".hero-follow").getByRole("link", { name: /follow us on x/i }).waitFor({ timeout: 8000 }).then(() => true, () => false);
      const sameAs = jsonLd.some((d) => d["@type"] === "Organization" && d.sameAs?.includes("https://x.com/GreenRoomTours"));
      // a link that leads nowhere: the brand's 404 with a way on
      await visitor.goto(url("/no-such-page/"), { waitUntil: "domcontentloaded" });
      const lost = await visitor.locator("h1").first().textContent({ timeout: 8000 }).catch(() => "");
      const wayOn = await visitor.getByRole("link", { name: /main page/i }).count();
      await visitor.close();
      await shot(page, "6-planner");
      await page.close();
      if (/booked by agents/i.test(h1)) return "Explore the demo band did not open the demo";
      if (!banner) return "the demo does not say it is a live demo";
      if (askWallet) return "the demo asks for a wallet";
      if (connectBanner !== 1) return `the demo has ${connectBanner} connect-wallet banners (want one)`;
      if (!currencies) return `the currency switch does not change the amounts (your share: ${shares.join(" / ")})`;
      if (!demoSignup || !phoneSignup) return `the demo has no email sign-up in view (desktop: ${demoSignup}, phone: ${phoneSignup})`;
      if (!home || !back) return `the logo does not lead back to the main page (landing: ${home}, way back: ${back})`;
      if (!venues) return "Venues does not lead from a country to a city to its rooms";
      if (!/route planner/i.test(planner)) return "the Route planner is not reachable without a wallet";
      if (!/plan your tour/i.test(planHeading ?? "") || !planAsDemo) return `a visitor planning a tour gets "${planHeading}" without a way to plan as the demo band`;
      if (!/not on the tour/i.test(lost ?? "") || !wayOn) return `a dead link shows "${lost}" without a way on`;
      if (!demoLink) return "/demo/ does not open the demo band";
      if (!/privacy/i.test(privacy ?? "") || !/impressum/i.test(impressum ?? "")) return `the legal pages do not open (privacy: "${privacy}", impressum: "${impressum}")`;
      if (!heroFollow) return "no Follow us on X button under the main page's buttons";
      if (!follow || !sameAs) return `Greenroom on X is not linked (${follow} links, in the structured data: ${sameAs})`;
      if (faqItems < 10 || faqData["@type"] !== "FAQPage" || faqData.mainEntity?.length !== faqItems) return `the questions and answers are missing or do not match their structured data (${faqItems} on the page, ${faqData.mainEntity?.length ?? 0} in the data)`;
      return null;
    });
  } finally {
    await browser.close();
    server.close();
  }
  return UI_CHECKS.map((c) => ({ ...c, ...(results.get(c.id) ?? { ok: false, detail: "did not run" }) }));
}

// npx tsx qa/src/ui-bot.ts [--no-build] [--shots <dir>]
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(fileURLToPath(import.meta.url), "../../..");
  const at = process.argv.indexOf("--shots");
  const shots = at === -1 ? undefined : resolve(process.argv[at + 1] ?? "qa/reports/ui");
  const checks = await runUiBot(root, { build: !process.argv.includes("--no-build"), log: console.log, shots });
  const passed = checks.filter((c) => c.ok).length;
  console.log(`\nUI bot: ${passed}/${checks.length} checks pass (score ${(1 + (9 * passed) / checks.length).toFixed(1)}/10)`);
  process.exit(passed === checks.length ? 0 : 1);
}
