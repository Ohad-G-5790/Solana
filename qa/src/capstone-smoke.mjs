import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import anchor from "@anchor-lang/core";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";

const idl = JSON.parse(readFileSync(new URL("../../packages/web/src/idl/capstone.json", import.meta.url), "utf8"));
const coder = new anchor.BorshAccountsCoder(idl);
const program = new PublicKey(process.env.CAPSTONE_TEST_PROGRAM_ID || idl.address);
const [configAddress] = PublicKey.findProgramAddressSync([Buffer.from("config")], program);
const wallet = () => Keypair.generate().publicKey;
const bn = value => new anchor.BN(value);
const account = data => ({ data: [data.toString("base64"), "base64"], executable: false,
  owner: program.toBase58(), lamports: 10_000_000, rentEpoch: 0 });
const configAccount = account(await coder.encode("EscrowConfig", { mint: wallet(), processor: wallet(), greenroom: wallet() }));
const showAccount = account(await coder.encode("EscrowShow", {
  tour: wallet(), band_profile: wallet(), venue_profile: wallet(),
  band: wallet(), venue: wallet(), door_staff: wallet(), show_date: 20270103, venue_time_zone: "Europe/Berlin",
  proposed_at: bn(1_788_000_000), expires_at: bn(1_788_604_800), booking_cutoff: bn(1_790_978_400),
  target_cutoff: bn(1_793_746_800), online_close: bn(1_798_986_000), show_start: bn(1_798_932_000),
  show_end: bn(1_799_018_400), finalize_at: bn(1_799_190_000), price: bn(12_500_000), capacity: 100,
  venue_bps: 3000, sold: 61, scanned: 0, collected: bn(762_500_000), outstanding: bn(762_500_000),
  disbursed: bn(0), band_confirmed: false, venue_confirmed: false, scan_budget_funded: false,
  scan_remaining: bn(0), scan_rent_payer: SystemProgram.programId, vault_closed: false,
  lifecycle: { SalesConfirmed: {} }, bump: 254,
}));

const site = process.env.CAPSTONE_TEST_URL ?? "http://127.0.0.1:3086";
const browser = await chromium.launch({
  executablePath: process.env.CAPSTONE_TEST_CHROME || undefined,
  headless: true,
});
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    let initialized = false;
    page.on("pageerror", error => errors.push(error.message));
    await page.route(/https:\/\/api\.devnet\.solana\.com\/?$/, async route => {
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, OPTIONS" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      const body = route.request().postDataJSON();
      const response = request => {
        if (initialized && request.method === "getProgramAccounts" && request.params[0] === program.toBase58()) {
          return { jsonrpc: "2.0", id: request.id, result: [{ pubkey: program.toBase58(), account: showAccount }] };
        }
        const value = initialized && request.method === "getAccountInfo" && request.params[0] === configAddress.toBase58()
          ? configAccount : null;
        return { jsonrpc: "2.0", id: request.id, result: { context: { slot: 1 }, value } };
      };
      await route.fulfill({ headers, json: Array.isArray(body) ? body.map(response) : response(body) });
    });
    await page.goto(site + "/", { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "USDC show escrow" }).click();
    await page.getByRole("heading", { name: "USDC ticket escrow", exact: true }).waitFor();
    await page.getByRole("heading", { name: "Escrow setup is pending" }).waitFor();
    await page.getByRole("heading", { name: "Professional payments" }).waitFor();
    await page.getByRole("button", { name: "Check again" }).click();
    await page.getByRole("heading", { name: "Escrow setup is pending" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Buy tickets" }).count(), 0);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

    initialized = true;
    await page.getByRole("button", { name: "Check again" }).click();
    await page.getByText("61 of 100", { exact: true }).waitFor();
    await page.getByText("12.50 USDC", { exact: true }).waitFor();
    await page.getByText(/60 sales by/).waitFor();
    await page.getByText(/Connect a wallet to act on this show/).waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));

    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Capstone navigation, setup and configured show layouts passed at ${width}px`);
  }

  if (process.env.CAPSTONE_TEST_SPONSOR === "1") {
    const response = await fetch(site + "/api/capstone/sponsor", {
      method: "POST", headers: { Origin: "https://untrusted.invalid", "Content-Type": "application/json" },
      body: JSON.stringify({ transaction: "invalid" }),
    });
    assert.equal(response.status, 403);
    console.log("Sponsor refused an unexpected origin");
  }
} finally {
  await browser.close();
}
