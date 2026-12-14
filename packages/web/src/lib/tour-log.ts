/**
 * A simulated tour as one file: every transaction with its instructions, fee, slot and Explorer link, plus the
 * money added up both ways. Pure: the page turns the text into a download.
 */
import idl from "@/idl/simulation.json";
import { explorerUrl } from "./config";
import { THANKS } from "./sim-pass";
import { tourById } from "./sim-tours";
import { ACTS, dayText, NETWORK_FEE, SIM_BAND, SIM_FEE, usdcText, type SimState, type SimTx } from "./tour-sim";

const PROGRAM = "69kLrcyf35o7bCpMxTQXLUVA3DrNWjBrFiYGNVcrkDM2";
const SOURCE = "https://github.com/Ohad-G-5790/Solana/tree/main/Greenroom%20Tours";
const PATCH = "https://github.com/Ohad-G-5790/Solana/blob/main/Greenroom%20Tours/simulation/simulation.patch";

const sol = (lamports: number) => (lamports / 1e9).toFixed(6), nine = (lamports: number) => (lamports / 1e9).toFixed(9);
const sum = <T>(items: T[], value: (item: T) => number) => items.reduce((total, item) => total + value(item), 0);
const stepOf = (tx: SimTx) => ACTS.find(({ id }) => id === tx.act)?.short ?? "";
const listed = (tx: SimTx) => tx.instructions.map(([name, count]) => (count > 1 ? `${name} x${count}` : name)).join(", ");
export const feeOf = (tx: SimTx) => tx.signers * NETWORK_FEE + (tx.priority ?? 0);
/** The program's actions that cost a fee: from the signer's USDC, or from the scan budget for a check-in. */
const PAID = new Set([...idl.instructions.filter(({ accounts }) => accounts.some(({ name }) => name === "fee")).map(({ name }) => name), "record_check_in"]);

/** Totals the page and the log both show. */
export function totals({ txs, money }: SimState) {
  const counts = new Map<string, number>();
  for (const { instructions } of txs) for (const [name, count] of instructions) counts.set(name, (counts.get(name) ?? 0) + count);
  const fees = sum(txs, feeOf), actions = sum([...counts], ([name, count]) => (PAID.has(name) ? count : 0));
  return {
    actions, actionFees: actions * SIM_FEE,
    /** What the tour cost the viewer in SOL: not all of it was spent on fees. */
    solCost: money.solLent + (txs[0] ? feeOf(txs[0]) : 0) - money.solBack,
    transactions: txs.length, signatures: sum(txs, ({ signers }) => signers), fees,
    instructions: sum([...counts.values()], (count) => count), counts: [...counts].sort((a, b) => b[1] - a[1]),
  };
}

export function logCsv(state: SimState, started: Date): string {
  const cell = (value: string | number) => (/[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));
  const rows = state.txs.map((tx, index) => [
    index + 1, new Date(started.getTime() + tx.at).toISOString(), stepOf(tx), tx.label, listed(tx), tx.signers, sol(feeOf(tx)), tx.slot, tx.signature, explorerUrl("tx", tx.signature),
  ]);
  return [["number", "confirmed_utc", "step", "what_happened", "instructions", "signatures", "network_fee_sol", "slot", "transaction", "explorer"], ...rows]
    .map((row) => row.map(cell).join(",")).join("\r\n");
}

const escape = (value: string | number) => String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const link = (href: string, text: string) => `<a href="${escape(href)}" target="_blank" rel="noreferrer">${escape(text)}</a>`;
const table = (head: string[], rows: string[][], numeric: number[] = []) => {
  const tone = (i: number) => (numeric.includes(i) ? ' class="n"' : "");
  return `<div class="scroll"><table><thead><tr>${head.map((h, i) => `<th${tone(i)}>${h}</th>`).join("")}</tr></thead><tbody>${
    rows.map((row) => `<tr>${row.map((value, i) => `<td${tone(i)}>${value}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
};
const address = (value: string) => link(explorerUrl("address", value), value);

export function logHtml(state: SimState, started: Date): string {
  const tour = tourById(state.tour), all = totals(state), { money } = state, price = tour.price;
  const when = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }).format(started);
  const sold = sum(state.stops, (stop) => stop.sold) * price, out = money.refunded + money.band + money.venues + money.greenroom + money.inEscrow;
  const spent = money.returned + money.greenroom + all.actionFees;
  const solIn = money.solLent + (state.txs[0] ? feeOf(state.txs[0]) : 0), solOut = money.solBack + all.fees + money.rent;
  const check = (left: number, right: number) => (left === right ? '<span class="ok">Adds up</span>' : `<span class="no">${state.doneMs ? "Does not add up" : "Not finished yet"}</span>`);
  const shows = state.stops.map((stop) => [
    escape(dayText(stop.date)), escape(stop.city), escape(stop.venue), String(stop.target), String(stop.sold),
    stop.state === "paid" ? "Played" : stop.state === "refunded" ? "Cancelled, refunded" : escape(stop.state), stop.replaces ? `Replaces ${escape(stop.replaces)}` : "",
    stop.payout ? usdcText(stop.payout.band, 4) : "", stop.payout ? usdcText(stop.payout.venue, 4) : "", stop.show ? link(explorerUrl("address", stop.show), `${stop.show.slice(0, 6)}…`) : "",
  ]);
  const txs = state.txs.map((tx, index) => [
    String(index + 1), escape(new Date(started.getTime() + tx.at).toISOString().slice(11, 19)), escape(stepOf(tx)), escape(tx.label), `<code>${escape(listed(tx))}</code>`,
    String(tx.signers), sol(feeOf(tx)), String(tx.slot), link(explorerUrl("tx", tx.signature), `${tx.signature.slice(0, 8)}…${tx.signature.slice(-6)}`),
  ]);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tour log: ${escape(SIM_BAND.name)}, ${escape(tour.title)}</title>
<style>
:root{color-scheme:light dark;--line:#8884;--soft:#8881;--accent:#0f8f43}
@media (prefers-color-scheme:dark){:root{--accent:#1ed760}}
body{font:15px/1.5 system-ui,sans-serif;max-width:1240px;margin:0 auto;padding:32px 20px 80px}
h1{font-size:30px;line-height:1.15;margin:0 0 4px}h2{font-size:20px;margin:36px 0 10px}p{max-width:75ch}
a{color:var(--accent)}code,pre{font-family:ui-monospace,Consolas,monospace;font-size:13px}
pre{padding:12px 14px;background:var(--soft);border-radius:8px;overflow-x:auto}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:20px 0 0;padding:0;list-style:none}
.facts li{padding:10px 14px;background:var(--soft);border-radius:8px}.facts b{display:block;font-size:22px}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%;font-size:14px}
th,td{text-align:left;padding:6px 12px 6px 0;border-bottom:1px solid var(--line);vertical-align:top}th{white-space:nowrap}
.n{text-align:right;font-variant-numeric:tabular-nums}td a{white-space:nowrap}.ok{color:var(--accent);font-weight:700}.no{font-weight:700}
.thanks{border-left:4px solid var(--accent);padding:2px 0 2px 16px;margin:24px 0}
</style></head><body>
<h1>Tour log: ${escape(SIM_BAND.name)}, ${escape(tour.title)}</h1>
<p>A simulated tour with real transactions on Solana devnet, started ${escape(when)} UTC. The band, the clubs and the fans are invented, and the money is devnet test money.</p>
${state.pass ? `<div class="thanks"><p><b>${escape(THANKS)}.</b><br>The thank-you is written on Solana, with a one-of-a-kind backstage pass: ${link(explorerUrl("tx", state.pass.signature), "the transaction")}, ${link(explorerUrl("address", state.pass.mint), "the pass")}.</p></div>` : ""}
<ul class="facts">
<li><b>${all.transactions}</b>transactions</li><li><b>${all.instructions.toLocaleString("en-GB")}</b>instructions</li><li><b>${all.signatures.toLocaleString("en-GB")}</b>signatures</li>
<li><b>${sol(all.fees)}</b>SOL in network fees</li>${state.doneMs ? `<li><b>${Math.round(state.doneMs / 1000)} s</b>from start to finish</li>` : ""}
</ul>

<h2>Where to look</h2>
${table(["What", "Address"], [
    ["The simulation program", address(PROGRAM)],
    ...(state.cast ? [["The band's wallet. It paid for nearly every transaction, so Explorer lists the whole tour there", address(state.cast.band)], ["The tour's account", address(state.cast.tour)]] : []),
    ["The source code", link(SOURCE, "Greenroom Tours on GitHub")],
  ])}
<p>The simulation runs a copy of the Greenroom escrow program with ${usdcText(SIM_FEE, 4)} fees instead of 0.01 USDC, sales targets of 50 to 60% instead of 60%, and a clock the band can move forward. Any signer can pay the SOL for purchases and scans; in the real escrow only Greenroom's processing wallet can. These four changes are ${link(PATCH, "one small patch")}. Everything else is the same code.</p>

<h2>Does the money add up?</h2>
${table(["Check", "In", "Out", "Result"], [
    [`Ticket money: what fans paid into escrow, against refunds, payouts and what is still in escrow`, usdcText(sold, 4), usdcText(out, 4), check(sold, out)],
    [`USDC: what the viewer lent, against ${usdcText(money.returned, 4)} that came back, Greenroom's 10% (${usdcText(money.greenroom, 4)}) and ${all.actions.toLocaleString("en-GB")} action fees of ${usdcText(SIM_FEE, 4)}`, usdcText(money.budget, 4), usdcText(spent, 4), check(money.budget, spent)],
    [`SOL: what the viewer paid in, against ${nine(money.solBack)} that came back, ${nine(all.fees)} in network fees and ${nine(money.rent)} in rent for the ${money.accounts} accounts that stay on Solana`, `${nine(solIn)} SOL`, `${nine(solOut)} SOL`, check(solIn, solOut)],
  ], [1, 2])}
<p>The two sides come from different places. What came back is the balance on Solana at the end, the action fees are counted from the instructions below, and the rent is read from the accounts that stay: the band, the tour, every club and show, and the pass.</p>

<h2>The shows</h2>
${table(["Date", "City", "Club", "Needs", "Sold", "Result", "", "To the band", "To the club", "Account"], shows, [3, 4, 7, 8])}

<h2>The instructions</h2>
${table(["Instruction", "Times"], all.counts.map(([name, count]) => [`<code>${escape(name)}</code>`, count.toLocaleString("en-GB")]), [1])}

<h2>Every transaction</h2>
<p>Times are UTC. The network fee is Solana's base fee, 5,000 lamports for each signature, plus the priority fee if your wallet added one.</p>
${table(["#", "Time", "Step", "What happened", "Instructions", "Signatures", "Fee in SOL", "Slot", "Explorer"], txs, [0, 5, 6, 7])}

<h2>Check any of it yourself</h2>
<pre>solana confirm -v ${escape(state.txs[0]?.signature ?? "SIGNATURE")} --url devnet
solana account ${escape(PROGRAM)} --url devnet</pre>
</body></html>`;
}
