import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { fixture } from "./fixture.mjs";

// Model the loader-owned metadata created by an upgradeable deployment, while executing the real .so.
test("configuration initialization is restricted to the deployed upgrade authority and cannot be replayed", async () => {
  const f = await fixture(), { sim } = f;
  const loader = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
  const [programData] = PublicKey.findProgramAddressSync([sim.programId.toBuffer()], loader);
  const authority = Keypair.generate(); sim.fund(authority);
  function write(address, owner, data, executable = false) {
    sim.svm.setAccount({ address: address.toBase58(), data, lamports: sim.svm.minimumBalanceForRentExemption(BigInt(data.length)), programAddress: owner.toBase58(), executable, space: BigInt(data.length) });
  }
  const executableData = Buffer.alloc(36); executableData.writeUInt32LE(2); programData.toBuffer().copy(executableData, 4);
  const metadata = Buffer.alloc(45); metadata.writeUInt32LE(3); metadata.writeBigUInt64LE(0n, 4); metadata[12] = 1; authority.publicKey.toBuffer().copy(metadata, 13);
  write(sim.programId, loader, executableData, true); write(programData, loader, metadata);
  write(f.config, SystemProgram.programId, Buffer.alloc(0));
  const initialize = signer => sim.send(f.ix("initialize_escrow", { greenroom: f.greenroom.publicKey, processor: f.processor.publicKey }, { authority: signer.publicKey, program: sim.programId, program_data: programData, config: f.config, mint: f.mint, system_program: SystemProgram.programId }), signer);
  sim.expectFailure(initialize(f.stranger), "Unauthorized");
  sim.expectSuccess(initialize(authority));
  const config = sim.account(f.config, "EscrowConfig");
  assert(config.mint.equals(f.mint)); assert(config.processor.equals(f.processor.publicKey));
  sim.expectFailure(initialize(authority));
});
