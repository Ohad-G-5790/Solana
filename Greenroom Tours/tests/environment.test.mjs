import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, SystemProgram, Transaction } from "@solana/web3.js";
import { getTransactionDecoder } from "@solana/kit";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";

// Check the actual simulator and transaction bridge before running program scenarios.
test("compiled test environment verifies signatures, moves SOL, and controls Clock", () => {
  const svm = new LiteSVM();
  const payer = Keypair.generate();
  const recipient = Keypair.generate();
  svm.airdrop(payer.publicKey.toBase58(), 2_000_000_000n);
  const clock = svm.getClock();
  clock.unixTimestamp = 1_799_193_600n;
  svm.setClock(clock);
  assert.equal(svm.getClock().unixTimestamp, 1_799_193_600n);
  const tx = new Transaction({ feePayer: payer.publicKey, recentBlockhash: svm.latestBlockhash() }).add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: recipient.publicKey, lamports: 1_000_000 })
  );
  tx.sign(payer);
  const result = svm.sendTransaction(getTransactionDecoder().decode(tx.serialize()));
  assert(!(result instanceof FailedTransactionMetadata));
  assert.equal(svm.getBalance(recipient.publicKey.toBase58()), 1_000_000n);
});
