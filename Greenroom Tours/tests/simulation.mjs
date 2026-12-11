import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import anchor from "@anchor-lang/core"; const { BorshAccountsCoder, BorshInstructionCoder } = anchor;
import { PublicKey, Transaction } from "@solana/web3.js";
import { getTransactionDecoder } from "@solana/kit";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";

export const root = fileURLToPath(new URL("../", import.meta.url));

/** Executes the compiled program with signature checks, SPL programs and an explicit Clock. */
export class GreenroomSimulation {
  constructor({ programPath = `${root}target/deploy/greenroom.so`, idlPath = `${root}target/idl/greenroom.json` } = {}) {
    this.idl = JSON.parse(readFileSync(idlPath, "utf8"));
    this.programId = new PublicKey(this.idl.address);
    this.instructions = new BorshInstructionCoder(this.idl);
    this.accounts = new BorshAccountsCoder(this.idl);
    this.svm = new LiteSVM();
    this.svm.addProgramFromFile(this.programId.toBase58(), programPath);
  }

  setTime(unixTimestamp) {
    const clock = this.svm.getClock();
    clock.unixTimestamp = BigInt(unixTimestamp);
    clock.slot += 1n;
    this.svm.setClock(clock);
    this.svm.expireBlockhash();
  }

  fund(wallet, lamports = 10_000_000_000n) {
    const result = this.svm.airdrop(wallet.publicKey.toBase58(), lamports);
    assert(!(result instanceof FailedTransactionMetadata), result?.toString());
  }

  send(instructions, feePayer, signers = []) {
    this.svm.expireBlockhash();
    const tx = new Transaction({ feePayer: feePayer.publicKey, recentBlockhash: this.svm.latestBlockhash() });
    tx.add(...(Array.isArray(instructions) ? instructions : [instructions]));
    const unique = [...new Map([feePayer, ...signers].map(signer => [signer.publicKey.toBase58(), signer])).values()];
    tx.sign(...unique);
    return this.svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()));
  }

  expectSuccess(result) {
    assert(!(result instanceof FailedTransactionMetadata), result instanceof FailedTransactionMetadata ? `${result.err()}\n${result.meta().logs().join("\n")}` : "");
    return result;
  }

  expectFailure(result, code) {
    assert(result instanceof FailedTransactionMetadata, "transaction unexpectedly succeeded");
    const logs = result.meta().logs().join("\n");
    if (code) assert(logs.includes(code), `expected ${code}, got ${result.err()}\n${logs}`);
    return result;
  }

  account(address, name) {
    const account = this.svm.getAccount(address.toBase58());
    assert(account.exists, `missing ${address}`);
    return this.accounts.decode(name, Buffer.from(account.data));
  }

  tokenBalance(address) {
    const account = this.svm.getAccount(address.toBase58());
    assert(account.exists, `missing token account ${address}`);
    return Buffer.from(account.data).readBigUInt64LE(64);
  }
}
