import anchor from "@anchor-lang/core"; const { BN } = anchor;
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, MINT_SIZE, createInitializeMint2Instruction, createAssociatedTokenAccountInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { GreenroomSimulation } from "./simulation.mjs";
import { instruction } from "./instruction.mjs";

export const bn = value => new BN(value.toString());
export const u32 = value => { const data = Buffer.alloc(4); data.writeUInt32LE(value); return data; };
export const pda = (sim, ...seeds) => PublicKey.findProgramAddressSync(seeds.map(seed => typeof seed === "string" ? Buffer.from(seed) : seed instanceof PublicKey ? seed.toBuffer() : seed), sim.programId)[0];

export async function fixture({ venueCapacity = 100, program } = {}) {
  const sim = new GreenroomSimulation(program);
  const band = Keypair.generate(), venue = Keypair.generate(), processor = Keypair.generate(), greenroom = Keypair.generate(), door = Keypair.generate(), stranger = Keypair.generate();
  for (const wallet of [band, venue, processor, greenroom, door, stranger]) sim.fund(wallet);
  const mint = Keypair.generate();
  sim.expectSuccess(sim.send([
    SystemProgram.createAccount({ fromPubkey: processor.publicKey, newAccountPubkey: mint.publicKey, space: MINT_SIZE, lamports: Number(sim.svm.minimumBalanceForRentExemption(BigInt(MINT_SIZE))), programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(mint.publicKey, 6, processor.publicKey, processor.publicKey),
  ], processor, [mint]));
  const config = pda(sim, "config");
  const configData = await sim.accounts.encode("EscrowConfig", { mint: mint.publicKey, greenroom: greenroom.publicKey, processor: processor.publicKey });
  // Configuration is seeded as a fixture. Initialization authority is tested separately.
  sim.svm.setAccount({ address: config.toBase58(), data: configData, lamports: sim.svm.minimumBalanceForRentExemption(BigInt(configData.length)), programAddress: sim.programId.toBase58(), executable: false, space: BigInt(configData.length) });
  const tokens = new Map();
  function tokenAccount(wallet, amount = 0n) {
    const address = getAssociatedTokenAddressSync(mint.publicKey, wallet.publicKey);
    sim.expectSuccess(sim.send(createAssociatedTokenAccountInstruction(processor.publicKey, address, wallet.publicKey, mint.publicKey), processor));
    if (amount) sim.expectSuccess(sim.send(createMintToInstruction(mint.publicKey, address, processor.publicKey, amount), processor));
    tokens.set(wallet.publicKey.toBase58(), address);
    return address;
  }
  for (const wallet of [band, venue, processor, greenroom, door, stranger]) tokenAccount(wallet, 10_000_000_000n);
  const bandProfile = pda(sim, "band", band.publicKey), venueProfile = pda(sim, "venue", venue.publicKey), tour = pda(sim, "tour", bandProfile, u32(0));
  const ix = (name, args, accounts) => instruction(sim, name, args, accounts);
  sim.setTime(1_788_000_000);
  sim.expectSuccess(sim.send(ix("register_band", { name: "Band", genre: "Rock" }, { authority: band.publicKey, band_profile: bandProfile, system_program: SystemProgram.programId }), band));
  sim.expectSuccess(sim.send(ix("register_venue", { name: "Venue", city: "Berlin", lat_e6: 52520000, lng_e6: 13405000, capacity: venueCapacity, time_zone: "Europe/Berlin" }, { authority: venue.publicKey, venue_profile: venueProfile, system_program: SystemProgram.programId }), venue));
  sim.expectSuccess(sim.send(ix("create_tour", { tour_id: 0, name: "Tour", region: "EU", starts_at: bn(1_780_000_000), ends_at: bn(1_850_000_000) }, { band_authority: band.publicKey, band_profile: bandProfile, tour, system_program: SystemProgram.programId }), band));
  const fee = wallet => ({ "fee.fee_payer": wallet.publicKey, "fee.config": config, "fee.mint": mint.publicKey, "fee.fee_source": tokens.get(wallet.publicKey.toBase58()), "fee.fee_destination": tokens.get(greenroom.publicKey.toBase58()), "fee.token_program": TOKEN_PROGRAM_ID });
  const pairCooldown = pda(sim, "cooldown", bandProfile, venueProfile);
  const terms = (date = 20270103, capacity = 100) => ({ show_date: date, venue_time_zone: "Europe/Berlin", online_minute: null, utc_offsets: [7200, 3600, 3600, 3600, 3600, 3600], price: bn(12_500_000), capacity, band_bps: 6000, venue_bps: 3000 });
  function propose(date = 20270103, changes = {}) {
    const show = pda(sim, "show", tour, venueProfile, u32(date));
    const vault = pda(sim, "vault", show), scanVault = pda(sim, "scan_budget", show);
    const t = { ...terms(date), ...changes };
    const result = sim.send(ix("propose_show", { terms: t }, { band: band.publicKey, band_profile: bandProfile, venue_profile: venueProfile, tour, pair_cooldown: pairCooldown, show, ...fee(band), mint: mint.publicKey, token_program: TOKEN_PROGRAM_ID, vault, system_program: SystemProgram.programId }), band);
    return { show, vault, scanVault, result };
  }
  function accept(show, signer = venue) {
    return sim.send(ix("accept_show", { door_staff: door.publicKey }, { venue: signer.publicKey, show, pair_cooldown: pairCooldown, ...fee(signer) }), processor, [signer]);
  }
  function buyer(amount = 1_000_000_000n) { const wallet = Keypair.generate(); tokenAccount(wallet, amount); return wallet; }
  function buy(show, vault, wallet, quantity) {
    const purchase = pda(sim, "ticket", show, wallet.publicKey);
    return { purchase, result: sim.send(ix("buy_ticket", { quantity }, { buyer: wallet.publicKey, processor: processor.publicKey, show, ...fee(wallet), vault, purchase, system_program: SystemProgram.programId }), processor, [wallet]) };
  }
  function process(name, show) { return sim.send(ix(name, {}, { show, ...fee(stranger) }), processor, [stranger]); }
  return { sim, ix, band, venue, processor, greenroom, door, stranger, mint: mint.publicKey, config, tokens, tokenAccount, bandProfile, venueProfile, tour, pairCooldown, fee, terms, propose, accept, buyer, buy, process };
}
