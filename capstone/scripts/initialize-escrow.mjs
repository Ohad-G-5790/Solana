#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import anchor from "@anchor-lang/core";
import { getMint, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import { instruction } from "../tests/instruction.mjs";

const { BorshAccountsCoder, BorshInstructionCoder } = anchor;
const loader = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const legacy = new PublicKey("4KSaYomRjbnijK1yAELZEGFMPsoPE6u7unY2T6mASUT8");
function required(env, name) {
  const value = env[name];
  if (!value) throw new Error(`Set ${name} before using this script.`);
  return value;
}

export async function initializeEscrow({ env = process.env, send = false, log = console.log } = {}) {
  const network = required(env, "CAPSTONE_NETWORK");
  if (network !== "localnet" && network !== "devnet") {
    throw new Error("CAPSTONE_NETWORK must be localnet or devnet.");
  }
  const idl = JSON.parse(await readFile(new URL("../target/idl/greenroom.json", import.meta.url), "utf8"));
  const programId = new PublicKey(idl.address);
  if (programId.equals(legacy)) throw new Error("Use a fresh capstone program ID.");
  const specification = {
    mint: new PublicKey(required(env, "CAPSTONE_MINT")),
    greenroom: new PublicKey(required(env, "CAPSTONE_GREENROOM")),
    processor: new PublicKey(required(env, "CAPSTONE_PROCESSOR")),
  };
  const port = Number(env.CAPSTONE_LOCALNET_PORT ?? 8899);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("CAPSTONE_LOCALNET_PORT is invalid.");
  const rpc = network === "localnet" ? `http://127.0.0.1:${port}` : "https://api.devnet.solana.com";
  const connection = new Connection(rpc, "confirmed");
  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], programId);
  const [programData] = PublicKey.findProgramAddressSync([programId.toBuffer()], loader);
  const [program, metadata, existing] = await connection.getMultipleAccountsInfo([programId, programData, config]);
  const mint = await getMint(connection, specification.mint, "confirmed", TOKEN_PROGRAM_ID);
  if (mint.decimals !== 6) throw new Error("Escrow requires a six-decimal SPL Token mint.");
  if (!program?.owner.equals(loader) || !program.executable || program.data.length < 36 ||
      program.data.readUInt32LE(0) !== 2 || !new PublicKey(program.data.subarray(4, 36)).equals(programData) ||
      !metadata?.owner.equals(loader) || metadata.data.length < 45 || metadata.data.readUInt32LE(0) !== 3 ||
      metadata.data[12] !== 1) {
    throw new Error("Expected an upgradeable deployment with an active authority on the selected network.");
  }
  const authority = new PublicKey(metadata.data.subarray(13, 45));
  const destination = getAssociatedTokenAddressSync(specification.mint, specification.greenroom);
  log("Network", network, "\nProgram", programId.toBase58(), "\nConfig", config.toBase58(),
    "\nUpgrade authority", authority.toBase58(), "\nMint", specification.mint.toBase58(),
    "\nProcessor", specification.processor.toBase58(), "\nFee token account", destination.toBase58());
  if (existing?.owner.equals(programId)) {
    const current = new BorshAccountsCoder(idl).decode("EscrowConfig", existing.data);
    if (!Object.entries(specification).every(([key, value]) => current[key].equals(value))) {
      throw new Error("This deployment already has different immutable escrow configuration.");
    }
    log("Escrow already initialized with the requested configuration.");
    return "existing";
  }
  if (existing && (!existing.owner.equals(SystemProgram.programId) || existing.data.length !== 0)) {
    throw new Error("The configuration address is occupied by an unexpected account.");
  }
  if (!send) {
    log("Preflight passed. Add --send to initialize from the upgrade-authority wallet.");
    return "preflight";
  }
  const signer = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(await readFile(required(env, "CAPSTONE_AUTHORITY_KEYPAIR"), "utf8"))));
  if (!signer.publicKey.equals(authority)) throw new Error("Keypair does not match the deployed upgrade authority.");
  const ix = instruction({ idl, programId, instructions: new BorshInstructionCoder(idl) }, "initialize_escrow",
    { greenroom: specification.greenroom, processor: specification.processor },
    { authority, program: programId, program_data: programData, config, mint: specification.mint, system_program: SystemProgram.programId });
  const latest = await connection.getLatestBlockhash();
  const transaction = new Transaction({ feePayer: authority, blockhash: latest.blockhash, lastValidBlockHeight: latest.lastValidBlockHeight }).add(ix);
  transaction.sign(signer);
  const signature = await connection.sendRawTransaction(transaction.serialize());
  const deadline = Date.now() + 40_000;
  while (Date.now() < deadline) {
    const status = (await connection.getSignatureStatuses([signature])).value[0];
    if (status?.err) throw new Error(`Initialization failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
      log("Escrow initialized", signature);
      return "initialized";
    }
    await new Promise(resolve => setTimeout(resolve, 400));
  }
  throw new Error(`Confirmation timed out. Check transaction ${signature} before retrying.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  initializeEscrow({ send: process.argv.includes("--send") }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
