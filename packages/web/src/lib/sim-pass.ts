/**
 * The encore of a simulated tour: a Token-2022 backstage pass for the viewer, dedicated to Turbin3.
 *
 * One transaction makes it a true one-off: the mint carries its own metadata, exactly one token goes to the
 * viewer, then the mint and metadata authorities are given up, and a memo signs the thank-you. Nobody ever holds
 * the authority over where the metadata lives.
 */
import { Keypair, PublicKey, SystemProgram, TransactionInstruction, type AccountMeta } from "@solana/web3.js";
import { Buffer } from "buffer";

const TOKEN_2022 = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const ASSOCIATED = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const MEMO = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const THANKS = "Thank you, Turbin3, for teaching us to build on Solana. From Greenroom and The Soundcheck Foxes";
const PASS = { name: "Turbin3 Backstage Pass", symbol: "T3PASS", uri: "https://greenroomtours.com/turbin3-pass.json" };

const NOBODY = Buffer.alloc(32); // no authority: 32 zero bytes
const MINT_WITH_POINTER = 234; // a mint account with the metadata pointer extension
/** Token-2022 metadata instructions are told apart by eight bytes, the others by one. */
const METADATA = { initialize_metadata: [210, 225, 30, 162, 88, 184, 77, 141], update_metadata_field: [221, 233, 49, 45, 181, 202, 220, 200], give_up_metadata_authority: [215, 228, 166, 228, 84, 100, 86, 123] };
const MINT: Record<number, string> = { 6: "give_up_mint_authority", 7: "mint_one", 20: "initialize_mint", 39: "initialize_metadata_pointer" };

const text = (value: string) => {
  const bytes = Buffer.from(value, "utf8"), size = Buffer.alloc(4);
  size.writeUInt32LE(bytes.length);
  return Buffer.concat([size, bytes]);
};
const writable = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: true });
const readonly = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: false });
const signer = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: true, isWritable: false });

export function passInstructionName(programId: PublicKey, data: Uint8Array): string | undefined {
  if (programId.equals(MEMO)) return "memo";
  if (!programId.equals(TOKEN_2022)) return undefined;
  const metadata = Object.entries(METADATA).find(([, bytes]) => bytes.every((byte, i) => data[i] === byte));
  return metadata?.[0] ?? MINT[data[0]];
}

/** Everything the pass needs, paid for and signed by the band's temporary wallet. */
export function backstagePass(band: PublicKey, viewer: PublicKey, facts: [string, string][]) {
  const mintKey = Keypair.generate(), mint = mintKey.publicKey;
  const account = PublicKey.findProgramAddressSync([viewer.toBuffer(), TOKEN_2022.toBuffer(), mint.toBuffer()], ASSOCIATED)[0];
  const token = (data: (number | Uint8Array)[], keys: AccountMeta[]) => new TransactionInstruction({
    programId: TOKEN_2022, keys, data: Buffer.concat(data.map((part) => (typeof part === "number" ? Buffer.from([part]) : Buffer.from(part)))),
  });
  const one = Buffer.alloc(8);
  one.writeBigUInt64LE(1n);
  const strings = [PASS.name, PASS.symbol, PASS.uri].map(text);
  const size = (parts: Buffer[]) => parts.reduce((sum, part) => sum + part.length, 0);
  // extension header, update authority, mint, the three strings, and the list of extra fields
  const space = MINT_WITH_POINTER + 4 + 32 + 32 + size(strings) + 4 + size(facts.flatMap(([key, value]) => [text(key), text(value)]));
  return {
    mint: mintKey, account, space,
    instructions: (lamports: number) => [
      SystemProgram.createAccount({ fromPubkey: band, newAccountPubkey: mint, lamports, space: MINT_WITH_POINTER, programId: TOKEN_2022 }),
      token([39, 0, NOBODY, mint.toBuffer()], [writable(mint)]),
      token([20, 0, band.toBuffer(), 0], [writable(mint)]),
      token([Buffer.from(METADATA.initialize_metadata), ...strings], [writable(mint), readonly(band), readonly(mint), signer(band)]),
      ...facts.map(([key, value]) => token([Buffer.from(METADATA.update_metadata_field), 3, text(key), text(value)], [writable(mint), signer(band)])),
      new TransactionInstruction({ programId: ASSOCIATED, data: Buffer.from([1]), keys: [
        { pubkey: band, isSigner: true, isWritable: true }, writable(account), readonly(viewer), readonly(mint), readonly(SystemProgram.programId), readonly(TOKEN_2022),
      ] }),
      token([7, one], [writable(mint), writable(account), signer(band)]),
      token([6, 0, 0], [writable(mint), signer(band)]),
      token([Buffer.from(METADATA.give_up_metadata_authority), NOBODY], [writable(mint), signer(band)]),
      new TransactionInstruction({ programId: MEMO, data: Buffer.from(THANKS, "utf8"), keys: [signer(band)] }),
    ],
  };
}
