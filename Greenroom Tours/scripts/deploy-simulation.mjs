#!/usr/bin/env node
// Deploys (or upgrades) the tour simulation program on devnet and initializes its config.
//   GREENROOM_SIM_PROGRAM=<program keypair> GREENROOM_SIM_AUTHORITY=<upgrade authority keypair> \
//   GREENROOM_SIM_FUNDER=<keypair with ~1.4 devnet SOL> node scripts/deploy-simulation.mjs
// It uploads through the upgradeable loader directly, because CLI 3.x cannot parse SBPF v3 files.
import { readFileSync } from "node:fs";
import { Connection, Keypair, PublicKey, SystemProgram, SYSVAR_CLOCK_PUBKEY, SYSVAR_RENT_PUBKEY, Transaction, TransactionInstruction } from "@solana/web3.js";
import anchor from "@anchor-lang/core";
import { instruction } from "../tests/instruction.mjs";

const LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const USDC = new PublicKey("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"); // Circle devnet USDC
const GREENROOM = new PublicKey("VWmCwdcsueHfRemR2jKfxCvBTfzzr1R7aQpZrkN112a");
const key = (name) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(process.env[name] ?? (() => { throw Error(`Set ${name}.`); })(), "utf8"))));
const [program, authority, funder] = ["GREENROOM_SIM_PROGRAM", "GREENROOM_SIM_AUTHORITY", "GREENROOM_SIM_FUNDER"].map(key);
const elf = readFileSync("target/simulation/greenroom.so"), idl = JSON.parse(readFileSync("target/simulation/greenroom.json", "utf8"));
if (idl.address !== program.publicKey.toBase58()) throw Error("The build's program ID does not match GREENROOM_SIM_PROGRAM.");
const connection = new Connection(process.env.GREENROOM_DEVNET_RPC ?? "https://api.devnet.solana.com", { commitment: "confirmed", disableRetryOnRateLimit: true });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const meta = (pubkey, isWritable = false, isSigner = false) => ({ pubkey, isWritable, isSigner });
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }, u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const patiently = async (call) => { for (let i = 0; ; i++) try { return await call(); } catch (e) { if (i >= 15 || !/429|fetch|socket|timeout|Blockhash/i.test(String(e?.message ?? e))) throw e; await sleep(Math.min(8000, 1000 * (i + 1))); } };
async function send(instructions, signers) {
  const { blockhash, lastValidBlockHeight } = await patiently(() => connection.getLatestBlockhash());
  const tx = new Transaction({ feePayer: signers[0].publicKey, blockhash, lastValidBlockHeight }).add(...instructions);
  tx.sign(...signers);
  const signature = await patiently(() => connection.sendRawTransaction(tx.serialize()));
  for (let i = 0; i < 90; i++) {
    const { value: [status] } = await patiently(() => connection.getSignatureStatuses([signature]));
    if (status?.err) throw Error(JSON.stringify(status.err));
    if (status && status.confirmationStatus !== "processed") return signature;
    await sleep(700);
  }
  throw Error(`${signature} was not confirmed`);
}

const [programData] = PublicKey.findProgramAddressSync([program.publicKey.toBuffer()], LOADER);
const existing = await patiently(() => connection.getAccountInfo(program.publicKey));
const header = 37, space = header + elf.length;
// GREENROOM_SIM_BUFFER resumes an upload that stopped halfway (the address it printed).
const resume = process.env.GREENROOM_SIM_BUFFER, buffer = resume ? { publicKey: new PublicKey(resume) } : Keypair.generate();
const rent = await connection.getMinimumBalanceForRentExemption(space), have = await connection.getBalance(authority.publicKey);
const need = (resume ? 0 : rent) + 20_000_000;
if (have < need) await send([SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: authority.publicKey, lamports: need - have })], [funder]);
console.log(`uploading ${elf.length} bytes (${(rent / 1e9).toFixed(3)} SOL of storage) to buffer ${buffer.publicKey.toBase58()}`);
if (!resume) await send([
  SystemProgram.createAccount({ fromPubkey: authority.publicKey, newAccountPubkey: buffer.publicKey, lamports: rent, space, programId: LOADER }),
  new TransactionInstruction({ programId: LOADER, data: u32(0), keys: [meta(buffer.publicKey, true), meta(authority.publicKey)] }),
], [authority, buffer]);

const CHUNK = 1000;
for (let round = 0; ; round++) {
  const onChain = await patiently(() => connection.getAccountInfo(buffer.publicKey, "confirmed"));
  const missing = [];
  for (let at = 0; at < elf.length; at += CHUNK) {
    const part = elf.subarray(at, at + CHUNK);
    if (!onChain || !Buffer.from(onChain.data.subarray(header + at, header + at + part.length)).equals(part)) missing.push(at);
  }
  console.log(`round ${round + 1}: ${missing.length} parts to send`);
  if (!missing.length) break;
  if (round > 12) throw Error("The upload did not finish.");
  let { blockhash } = await patiently(() => connection.getLatestBlockhash());
  for (const [index, at] of missing.entries()) {
    if (index && index % 60 === 0) ({ blockhash } = await patiently(() => connection.getLatestBlockhash()));
    const part = elf.subarray(at, at + CHUNK);
    const tx = new Transaction({ feePayer: authority.publicKey, recentBlockhash: blockhash }).add(new TransactionInstruction({
      programId: LOADER, data: Buffer.concat([u32(1), u32(at), u64(part.length), part]), keys: [meta(buffer.publicKey, true), meta(authority.publicKey, false, true)],
    }));
    tx.sign(authority);
    await patiently(() => connection.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 5 }));
    await sleep(160);
  }
  await sleep(6000);
}

const tail = [meta(SYSVAR_RENT_PUBKEY), meta(SYSVAR_CLOCK_PUBKEY)];
if (!existing) {
  const programRent = await connection.getMinimumBalanceForRentExemption(36);
  console.log("deploy", await send([
    SystemProgram.createAccount({ fromPubkey: authority.publicKey, newAccountPubkey: program.publicKey, lamports: programRent, space: 36, programId: LOADER }),
    new TransactionInstruction({ programId: LOADER, data: Buffer.concat([u32(2), u64(elf.length)]), keys: [
      meta(authority.publicKey, true, true), meta(programData, true), meta(program.publicKey, true), meta(buffer.publicKey, true), ...tail, meta(SystemProgram.programId), meta(authority.publicKey, false, true)] }),
  ], [authority, program]));
} else {
  console.log("upgrade", await send([new TransactionInstruction({ programId: LOADER, data: u32(3), keys: [
    meta(programData, true), meta(program.publicKey, true), meta(buffer.publicKey, true), meta(authority.publicKey, true), ...tail, meta(authority.publicKey, false, true)] })], [authority]));
}

const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], program.publicKey);
if (!(await patiently(() => connection.getAccountInfo(config)))) {
  await sleep(3000); // a new program runs from the next slot
  const sim = { idl, programId: program.publicKey, instructions: new anchor.BorshInstructionCoder(idl) };
  console.log("initialize", await send([instruction(sim, "initialize_escrow", { greenroom: GREENROOM, processor: authority.publicKey }, {
    authority: authority.publicKey, program: program.publicKey, program_data: programData, config, mint: USDC, system_program: SystemProgram.programId })], [authority]));
}
const left = await connection.getBalance(authority.publicKey);
if (left > 10_000_000) await send([SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: funder.publicKey, lamports: left - 5_000_000 })], [authority]);
console.log("live:", program.publicKey.toBase58());
