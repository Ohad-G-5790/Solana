import assert from "node:assert/strict";
import { chromium } from "playwright";

const site = process.env.CAPSTONE_TEST_URL ?? "http://127.0.0.1:3086";
const browser = await chromium.launch({
  executablePath: process.env.CAPSTONE_TEST_CHROME || undefined,
  headless: true,
});
try {
  for (const width of [390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route(/https:\/\/api\.devnet\.solana\.com\/?$/, async route => {
      const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, OPTIONS" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      const body = route.request().postDataJSON();
      const response = request => ({
        jsonrpc: "2.0", id: request.id, result: { context: { slot: 1 }, value: null },
      });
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
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Capstone navigation, uninitialized deployment state and layout passed at ${width}px`);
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
