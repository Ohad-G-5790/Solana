#!/usr/bin/env node
/**
 * Sets up the wallet behind the site's own test-USDC faucet (packages/web/src/lib/faucet.ts). Run it yourself:
 *
 *   node scripts/faucet-wallet.mjs            make the wallet (once), give its key to the Cloudflare Worker, show its balance
 *   node scripts/faucet-wallet.mjs --balance  only show the balance
 *   --keys <folder>                           where the key file lives; default: Greenroom-backups/faucet next to the repository
 *
 * The key goes from the file straight into `wrangler secret put`. It is never printed, and never saved inside the repository.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const stop = (reason) => {
  console.error(reason);
  process.exit(1);
};
const at = args.indexOf("--keys");
if (at >= 0 && (!args[at + 1] || args[at + 1].startsWith("--"))) stop("Write the folder after --keys.");
const folder = at >= 0 ? resolve(args[at + 1]) : join(dirname(repo), "Greenroom-backups", "faucet");
const inside = relative(repo, folder);
if (!inside.startsWith("..") && !isAbsolute(inside)) stop("Choose a folder outside the repository: a key file must never be committed.");

const file = join(folder, "faucet-wallet.json");
const balanceOnly = args.includes("--balance");
if (!existsSync(file)) {
  if (balanceOnly) stop(`There is no faucet wallet yet (${file}). Run this without --balance first.`);
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600, flag: "wx" });
  console.log(`Made a new wallet. Its key is in ${file}. Keep that file to yourself.`);
}
const key = readFileSync(file, "utf8").trim();
let wallet;
try {
  wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(key))).publicKey;
} catch {
  stop(`The key file is damaged: ${file}`); // and not the error itself: it would quote the key
}

if (!balanceOnly) {
  console.log("Giving the key to the Cloudflare Worker \"solana\"…");
  const put = spawnSync("npx --yes wrangler@4 secret put FAUCET_KEYPAIR --name solana", {
    cwd: repo, input: key, stdio: ["pipe", "inherit", "inherit"], shell: true, // npx is a .cmd file on Windows
  });
  if (put.status !== 0) stop("\nCloudflare did not take the key. Sign in with `npx wrangler login`, then run this again. The wallet stays the same.");
}

const mint = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU");
const [account] = PublicKey.findProgramAddressSync(
  [wallet.toBuffer(), new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA").toBuffer(), mint.toBuffer()],
  new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
);
const connection = new Connection(process.env.GREENROOM_DEVNET_RPC ?? "https://api.devnet.solana.com", "confirmed");
let balance;
try {
  const [owner, info] = await connection.getMultipleAccountsInfo([wallet, account]);
  const sol = (owner?.lamports ?? 0) / 1e9, usdc = info ? Number(info.data.readBigUInt64LE(64)) / 1e6 : 0;
  const gifts = sol >= 0.005 ? Math.floor(usdc / 20) : 0;
  balance = `Test USDC       ${usdc}
Test SOL        ${sol}
Enough for      ${gifts} visitor${gifts === 1 ? "" : "s"} (20 USDC each)`;
} catch {
  balance = "Solana devnet did not answer, so the balance is not known. Look again later with --balance.";
}

console.log(`${balanceOnly ? "" : "\nThe key is stored. The faucet is on as soon as the wallet below has money."}
Faucet wallet   ${wallet.toBase58()}
${balance}

Fill it here, with the address above:
  USDC  https://faucet.circle.com/   (pick Solana Devnet)
  SOL   https://faucet.solana.com/?walletAddress=${wallet.toBase58()}&amount=1   (once is enough for hundreds of visitors)
`);
