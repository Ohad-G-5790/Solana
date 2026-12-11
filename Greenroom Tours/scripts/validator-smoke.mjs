#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { createInitializeMint2Instruction, MINT_SIZE, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import anchor from "@anchor-lang/core"; const { BorshAccountsCoder, BorshInstructionCoder } = anchor;
import { initializeEscrow } from "./initialize-escrow.mjs";

async function waitForSignature(connection, signature) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const result = await connection.getSignatureStatuses([signature]);
    const status = result.value[0];
    if (status?.err) throw new Error(JSON.stringify(status.err));
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("transaction confirmation timed out");
}

// Separate real-validator smoke test: JSON RPC, compiled program, transaction signing and rent.
const idl = JSON.parse(readFileSync("target/idl/greenroom.json", "utf8"));
const programId = new PublicKey(idl.address);
const ledger = mkdtempSync(join(tmpdir(), "greenroom-validator-"));
const port = Number(process.env.GREENROOM_RPC_PORT ?? 18899);
const bin = process.env.GREENROOM_VALIDATOR ?? "solana-test-validator";
const payer = Keypair.generate();
const child = spawn(bin, ["--ledger", ledger, "--rpc-port", String(port), "--bind-address", "127.0.0.1", "--upgradeable-program", programId.toBase58(), resolve("target/deploy/greenroom.so"), payer.publicKey.toBase58(), "--reset", "--quiet"], { stdio: ["ignore", "pipe", "pipe"] });
let output = "", launchError;
child.stdout.on("data", data => { output = (output + data).slice(-6000); });
child.stderr.on("data", data => { output = (output + data).slice(-6000); });
child.on("error", error => { launchError = error; });
try {
  const connection = new Connection(`http://127.0.0.1:${port}`, "confirmed");
  const limit = Date.now() + 60_000;
  let ready = false;
  while (Date.now() < limit) {
    if (launchError) throw launchError;
    if (child.exitCode !== null) throw new Error(`validator exited ${child.exitCode}: ${output}`);
    try { await connection.getVersion(); ready = true; break; } catch { await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  assert(ready, `validator startup timed out: ${output}`);
  const program = await connection.getAccountInfo(programId);
  assert(program?.executable, "compiled program is not executable");
  const airdrop = await connection.requestAirdrop(payer.publicKey, 1_000_000_000);
  await waitForSignature(connection, airdrop);
  const [band] = PublicKey.findProgramAddressSync([Buffer.from("band"), payer.publicKey.toBuffer()], programId);
  const ix = { programId, keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: true }, { pubkey: band, isSigner: false, isWritable: true }, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }], data: new BorshInstructionCoder(idl).encode("register_band", { name: "Smoke", genre: "Rock" }) };
  const latest = await connection.getLatestBlockhash("confirmed");
  const transaction = new Transaction({ feePayer: payer.publicKey, recentBlockhash: latest.blockhash }).add(ix);
  transaction.sign(payer);
  const signature = await connection.sendRawTransaction(transaction.serialize());
  await waitForSignature(connection, signature);
  const account = await connection.getAccountInfo(band);
  assert(account?.owner.equals(programId));
  console.log(`Validator smoke passed: register_band ${signature}`);

  const mint = Keypair.generate();
  const mintBlockhash = await connection.getLatestBlockhash();
  const createMint = new Transaction({ feePayer: payer.publicKey, recentBlockhash: mintBlockhash.blockhash }).add(
    SystemProgram.createAccount({
      fromPubkey: payer.publicKey,
      newAccountPubkey: mint.publicKey,
      lamports: await connection.getMinimumBalanceForRentExemption(MINT_SIZE),
      space: MINT_SIZE,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeMint2Instruction(mint.publicKey, 6, payer.publicKey, null),
  );
  createMint.sign(payer, mint);
  await waitForSignature(connection, await connection.sendRawTransaction(createMint.serialize()));
  const keypairPath = join(ledger, "temporary-smoke-authority.json");
  writeFileSync(keypairPath, JSON.stringify(Array.from(payer.secretKey)), { mode: 0o600, flag: "wx" });
  const greenroom = Keypair.generate().publicKey;
  const processor = Keypair.generate().publicKey;
  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], programId);
  const env = {
    ...process.env,
    CAPSTONE_NETWORK: "localnet",
    CAPSTONE_LOCALNET_PORT: String(port),
    CAPSTONE_MINT: mint.publicKey.toBase58(),
    CAPSTONE_GREENROOM: greenroom.toBase58(),
    CAPSTONE_PROCESSOR: processor.toBase58(),
    CAPSTONE_AUTHORITY_KEYPAIR: keypairPath,
  };
  const runInitializer = (send = false) => initializeEscrow({ env, send, log: () => {} });
  assert.equal(await runInitializer(), "preflight");
  assert.equal(await connection.getAccountInfo(config), null);
  assert.equal(await runInitializer(true), "initialized");
  const configuration = await connection.getAccountInfo(config);
  assert(configuration?.owner.equals(programId));
  const state = new BorshAccountsCoder(idl).decode("EscrowConfig", configuration.data);
  assert(state.mint.equals(mint.publicKey));
  assert(state.greenroom.equals(greenroom));
  assert(state.processor.equals(processor));
  assert.equal(await runInitializer(true), "existing");
  console.log("Validator smoke passed: Devnet initialization script preflight, initialize and replay check");
} finally {
  if (child.exitCode === null && !launchError) {
    child.kill("SIGTERM");
    await new Promise(resolve => child.once("exit", resolve));
  }
  rmSync(ledger, { recursive: true, force: true });
}
