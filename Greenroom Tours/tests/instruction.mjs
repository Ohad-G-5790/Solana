import { TransactionInstruction, PublicKey } from "@solana/web3.js";

const normalized = value => value.replace(/_/g, "").toLowerCase();

/** Resolve all metas from the generated IDL so account order follows the compiled interface. */
export function instruction(sim, name, args, accounts) {
  const def = sim.idl.instructions.find(entry => normalized(entry.name) === normalized(name));
  if (!def) throw new Error(`IDL has no instruction ${name}`);
  const keys = [];
  function collect(entries, prefix = "") {
    for (const account of entries) {
      const path = prefix ? `${prefix}.${account.name}` : account.name;
      if (account.accounts) {
        collect(account.accounts, path);
        continue;
      }
      let value = accounts[path] ?? accounts[account.name];
      if (value === undefined && account.address) value = new PublicKey(account.address);
      if (value === null && account.optional) value = sim.programId;
      if (!value) throw new Error(`Missing ${name} account ${path}`);
      keys.push({ pubkey: value, isSigner: account.signer ?? false, isWritable: account.writable ?? false });
    }
  }
  collect(def.accounts);
  return new TransactionInstruction({ programId: sim.programId, keys, data: sim.instructions.encode(def.name, args) });
}
