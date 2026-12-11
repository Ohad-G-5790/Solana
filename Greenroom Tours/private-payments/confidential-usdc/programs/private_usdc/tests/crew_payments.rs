//! Confidential professional payments (REQ-CREW-004 to 008, APP-01) on
//! Token-2022 confidential transfers, with real zero-knowledge proofs verified
//! by the ZK ElGamal proof program inside LiteSVM.
//!
//! Amounts follow the requirements' acceptance tests: the band owes a session
//! player a fixed 150.00 USDC, the player pays a 0.01 USDC recipient fee and
//! receives 149.99 USDC, and Greenroom collects the 0.01 USDC.
//!
//! Devnet and mainnet currently have the ZK ElGamal proof program switched off
//! (feature "Re-enables zk-elgamal-proof program" is inactive), so this flow
//! runs only in LiteSVM or on a local validator until it is re-enabled.
//!
//! Build the program first:
//!   cargo-build-sbf --tools-version v1.57 --arch v3
//! then run:
//!   cargo +stable test

use anchor_lang::{prelude::Pubkey, solana_program::instruction::Instruction, InstructionData, ToAccountMetas};
use litesvm::LiteSVM;
use proofext::instruction::ProofLocation;
use proofgen::transfer_with_fee::transfer_with_fee_split_proof_data;
use solana_compute_budget_interface::ComputeBudgetInstruction;
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;
use std::num::NonZeroI8;
use t22::{
    extension::{
        confidential_transfer::{instruction as ct_ix, ConfidentialTransferAccount},
        confidential_transfer_fee::{instruction as fee_ix, ConfidentialTransferFeeAmount},
        transfer_fee::instruction::initialize_transfer_fee_config,
        BaseStateWithExtensions, ExtensionType, StateWithExtensions,
    },
    instruction::{initialize_account3, initialize_mint2, mint_to},
    state::{Account as TokenAccountState, Mint as MintState},
};
use zk::{
    encryption::{
        auth_encryption::{AeCiphertext, AeKey},
        derivation::derive_confidential_keys,
        elgamal::{ElGamalCiphertext, ElGamalKeypair, ElGamalPubkey},
        pedersen::PedersenOpening,
    },
    zk_elgamal_proof_program::{
        ciphertext_ciphertext_equality::build_ciphertext_ciphertext_equality_proof_data,
        pubkey_validity::build_pubkey_validity_proof_data,
    },
};
use zkif::{
    instruction::{close_context_state, ContextStateInfo, ProofInstruction},
    proof_data::ZkProofData,
    state::ProofContextState,
};

const TOKEN: Pubkey = anchor_spl::token::ID;
const TOKEN_2022: Pubkey = anchor_spl::token_2022::ID;
const ZK_PROGRAM: Pubkey = zkif::ID;
/// The public show escrow deployed on devnet. Professional payments must not touch it.
const SHOW_ESCROW: &str = "GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp";

const DECIMALS: u8 = 6;
const USDC: u64 = 1_000_000;
/// REQ-CREW-008: one 0.01 USDC fee per payment, taken from what the professional
/// receives. A 100% rate capped at 10,000 base units withholds exactly that on
/// any payment of 0.01 USDC or more.
const FEE_BASIS_POINTS: u16 = 10_000;
const RECIPIENT_FEE: u64 = 10_000;
const GROSS: u64 = 150 * USDC; // 150.00 USDC owed (REQ-CREW-001)
const NET: u64 = GROSS - RECIPIENT_FEE; // 149.99 USDC received

// ---------------------------------------------------------------------------
// Chain harness: every message sent is kept so REQ-CREW-005 can inspect it.
// ---------------------------------------------------------------------------

struct Chain {
    svm: LiteSVM,
    payer: Keypair,
    messages: Vec<Vec<u8>>,
    logs: Vec<String>,
}

impl Chain {
    fn new() -> Self {
        let mut svm = LiteSVM::new();
        let payer = Keypair::new();
        svm.airdrop(&payer.pubkey(), 100_000_000_000).unwrap();
        let so = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/deploy/private_usdc.so");
        svm.add_program_from_file(private_usdc::ID, &so)
            .expect("build the program first: cargo-build-sbf --tools-version v1.57 --arch v3");
        Chain { svm, payer, messages: vec![], logs: vec![] }
    }

    fn sign(&self, ixs: &[Instruction], signers: &[&Keypair]) -> Transaction {
        let message = Message::new(ixs, Some(&self.payer.pubkey()));
        let required = &message.account_keys[..message.header.num_required_signatures as usize];
        let mut all: Vec<&Keypair> = vec![&self.payer];
        all.extend(signers.iter().filter(|signer| required.contains(&signer.pubkey())));
        let mut tx = Transaction::new_unsigned(message);
        tx.try_sign(&all, self.svm.latest_blockhash()).unwrap();
        tx
    }

    fn submit(&mut self, tx: Transaction) -> Result<(), String> {
        self.messages.push(tx.message_data());
        match self.svm.send_transaction(tx) {
            Ok(meta) => {
                self.logs.extend(meta.logs);
                Ok(())
            }
            Err(failed) => {
                self.logs.extend(failed.meta.logs.clone());
                Err(format!("{:?}\n{}", failed.err, failed.meta.logs.join("\n")))
            }
        }
    }

    fn try_send(&mut self, ixs: &[Instruction], signers: &[&Keypair]) -> Result<(), String> {
        let tx = self.sign(ixs, signers);
        self.submit(tx)
    }

    fn send(&mut self, ixs: &[Instruction], signers: &[&Keypair]) {
        if let Err(error) = self.try_send(ixs, signers) {
            panic!("transaction failed: {error}");
        }
    }

    fn create(&mut self, account: &Keypair, space: usize, owner: &Pubkey) -> Instruction {
        let lamports = self.svm.minimum_balance_for_rent_exemption(space);
        solana_system_interface::instruction::create_account(&self.payer.pubkey(), &account.pubkey(), lamports, space as u64, owner)
    }

    fn token_amount(&self, account: &Pubkey) -> u64 {
        let data = self.svm.get_account(account).unwrap().data;
        StateWithExtensions::<TokenAccountState>::unpack(&data).unwrap().base.amount
    }

    fn supply(&self, mint: &Pubkey) -> u64 {
        let data = self.svm.get_account(mint).unwrap().data;
        StateWithExtensions::<MintState>::unpack(&data).unwrap().base.supply
    }
}

// ---------------------------------------------------------------------------
// Greenroom private USDC: a USDC mint, the private Token-2022 mint and its vault.
// ---------------------------------------------------------------------------

/// A wallet with a USDC account and a confidential private-USDC account.
struct Holder {
    owner: Keypair,
    usdc: Pubkey,
    account: Pubkey,
    elgamal: ElGamalKeypair,
    aes: AeKey,
}

struct World {
    chain: Chain,
    usdc_issuer: Keypair,
    usdc_mint: Pubkey,
    private_mint: Pubkey,
    authority: Pubkey,
    vault: Pubkey,
    /// Greenroom signs fee withdrawals (the mint's withdraw-withheld authority).
    greenroom: Keypair,
    /// Greenroom's ElGamal key: every withheld fee is encrypted to it.
    fee_key: ElGamalKeypair,
}

impl World {
    fn new() -> Self {
        let mut chain = Chain::new();
        let usdc_issuer = Keypair::new();
        let greenroom = Keypair::new();
        let fee_key = ElGamalKeypair::new_rand();

        // USDC: a classic SPL token with six decimals, like Circle's devnet USDC.
        let usdc_mint = Keypair::new();
        let create = chain.create(&usdc_mint, 82, &TOKEN);
        chain.send(
            &[create, initialize_mint2(&TOKEN, &usdc_mint.pubkey(), &usdc_issuer.pubkey(), None, DECIMALS).unwrap()],
            &[&usdc_mint],
        );

        // Private USDC: Token-2022 with a fixed 0.01 recipient fee, confidential
        // balances, and fees encrypted to Greenroom. No one can change the fee
        // or approve accounts; only the program's PDA can mint.
        let private_mint = Keypair::new();
        let (authority, _) = Pubkey::find_program_address(
            &[private_usdc::AUTHORITY_SEED, usdc_mint.pubkey().as_ref(), private_mint.pubkey().as_ref()],
            &private_usdc::ID,
        );
        let space = ExtensionType::try_calculate_account_len::<MintState>(&[
            ExtensionType::TransferFeeConfig,
            ExtensionType::ConfidentialTransferMint,
            ExtensionType::ConfidentialTransferFeeConfig,
        ])
        .unwrap();
        let fee_pubkey: [u8; 32] = fee_key.pubkey().into();
        let create = chain.create(&private_mint, space, &TOKEN_2022);
        let mint = private_mint.pubkey();
        chain.send(
            &[
                create,
                initialize_transfer_fee_config(&TOKEN_2022, &mint, None, Some(&greenroom.pubkey()), FEE_BASIS_POINTS, RECIPIENT_FEE).unwrap(),
                ct_ix::initialize_mint(&TOKEN_2022, &mint, None, true, None).unwrap(),
                fee_ix::initialize_confidential_transfer_fee_config(&TOKEN_2022, &mint, None, &fee_pubkey.into()).unwrap(),
                initialize_mint2(&TOKEN_2022, &mint, &authority, None, DECIMALS).unwrap(),
            ],
            &[&private_mint],
        );

        // The USDC vault, owned by the same PDA.
        let vault = Keypair::new();
        let create = chain.create(&vault, 165, &TOKEN);
        chain.send(&[create, initialize_account3(&TOKEN, &vault.pubkey(), &usdc_mint.pubkey(), &authority).unwrap()], &[&vault]);

        World {
            chain,
            usdc_issuer,
            usdc_mint: usdc_mint.pubkey(),
            private_mint: mint,
            authority,
            vault: vault.pubkey(),
            greenroom,
            fee_key,
        }
    }

    /// A wallet holding `usdc` public USDC and a configured confidential account.
    fn holder(&mut self, usdc: u64) -> Holder {
        let owner = Keypair::new();
        self.chain.svm.airdrop(&owner.pubkey(), 1_000_000_000).unwrap();

        let usdc_account = Keypair::new();
        let create = self.chain.create(&usdc_account, 165, &TOKEN);
        let mut ixs = vec![create, initialize_account3(&TOKEN, &usdc_account.pubkey(), &self.usdc_mint, &owner.pubkey()).unwrap()];
        if usdc > 0 {
            ixs.push(mint_to(&TOKEN, &self.usdc_mint, &usdc_account.pubkey(), &self.usdc_issuer.pubkey(), &[], usdc).unwrap());
        }
        let issuer = self.usdc_issuer.insecure_clone();
        self.chain.send(&ixs, &[&usdc_account, &issuer]);

        // Token-2022 account sized for the fee and both confidential extensions.
        let space = ExtensionType::try_calculate_account_len::<TokenAccountState>(&[
            ExtensionType::TransferFeeAmount,
            ExtensionType::ConfidentialTransferAccount,
            ExtensionType::ConfidentialTransferFeeAmount,
        ])
        .unwrap();
        let account = Keypair::new();
        let create = self.chain.create(&account, space, &TOKEN_2022);
        self.chain.send(
            &[create, initialize_account3(&TOKEN_2022, &account.pubkey(), &self.private_mint, &owner.pubkey()).unwrap()],
            &[&account],
        );

        // The wallet derives its encryption keys from a signature, as wallets do.
        let (elgamal, aes) = derive_confidential_keys(&owner, b"").unwrap();
        let proof = build_pubkey_validity_proof_data(&elgamal).unwrap();
        let ixs = ct_ix::configure_account(
            &TOKEN_2022,
            &account.pubkey(),
            &self.private_mint,
            &aes.encrypt(0).into(),
            65_536,
            &owner.pubkey(),
            &[],
            ProofLocation::InstructionOffset(NonZeroI8::new(1).unwrap(), &proof),
        )
        .unwrap();
        self.chain.send(&ixs, &[&owner]);

        Holder { owner, usdc: usdc_account.pubkey(), account: account.pubkey(), elgamal, aes }
    }

    fn wrap_ix(&self, holder: &Holder, usdc_mint: Pubkey, amount: u64) -> Instruction {
        Instruction {
            program_id: private_usdc::ID,
            accounts: private_usdc::accounts::WrapUsdc {
                user: holder.owner.pubkey(),
                usdc_mint,
                private_mint: self.private_mint,
                authority: self.authority,
                vault: self.vault,
                user_usdc: holder.usdc,
                user_private: holder.account,
                usdc_token_program: TOKEN,
                private_token_program: TOKEN_2022,
            }
            .to_account_metas(None),
            data: private_usdc::instruction::WrapUsdc { amount }.data(),
        }
    }

    fn unwrap_ix(&self, signer: &Keypair, from: &Holder, to_usdc: Pubkey, amount: u64) -> Instruction {
        Instruction {
            program_id: private_usdc::ID,
            accounts: private_usdc::accounts::UnwrapUsdc {
                user: signer.pubkey(),
                usdc_mint: self.usdc_mint,
                private_mint: self.private_mint,
                authority: self.authority,
                vault: self.vault,
                user_usdc: to_usdc,
                user_private: from.account,
                usdc_token_program: TOKEN,
                private_token_program: TOKEN_2022,
            }
            .to_account_metas(None),
            data: private_usdc::instruction::UnwrapUsdc { amount }.data(),
        }
    }

    /// Wrap USDC and move it into the holder's confidential available balance.
    fn fund_privately(&mut self, holder: &Holder, amount: u64) {
        let wrap = self.wrap_ix(holder, self.usdc_mint, amount);
        let deposit = ct_ix::deposit(&TOKEN_2022, &holder.account, &self.private_mint, amount, DECIMALS, &holder.owner.pubkey(), &[]).unwrap();
        self.chain.send(&[wrap, deposit], &[&holder.owner]);
        self.apply_pending(holder);
    }

    fn ct(&self, account: &Pubkey) -> ConfidentialTransferAccount {
        let data = self.chain.svm.get_account(account).unwrap().data;
        *StateWithExtensions::<TokenAccountState>::unpack(&data)
            .unwrap()
            .get_extension::<ConfidentialTransferAccount>()
            .unwrap()
    }

    /// The available balance, decrypted from the on-chain ElGamal ciphertext.
    fn available(&self, holder: &Holder) -> u64 {
        let ciphertext: ElGamalCiphertext = self.ct(&holder.account).available_balance.try_into().unwrap();
        holder.elgamal.secret().decrypt_u32(&ciphertext).unwrap()
    }

    fn pending(&self, holder: &Holder) -> u64 {
        pending_with(&self.ct(&holder.account), holder.elgamal.secret()).unwrap()
    }

    fn apply_pending(&mut self, holder: &Holder) {
        let ct = self.ct(&holder.account);
        let counter: u64 = ct.pending_balance_credit_counter.into();
        let total = self.available(holder) + self.pending(holder);
        let ix = ct_ix::apply_pending_balance(&TOKEN_2022, &holder.account, counter, &holder.aes.encrypt(total).into(), &holder.owner.pubkey(), &[]).unwrap();
        self.chain.send(&[ix], &[&holder.owner]);
    }

    /// The fee withheld on an account, readable only with Greenroom's key.
    fn withheld(&self, account: &Pubkey) -> u64 {
        let ciphertext = self.withheld_ciphertext(account);
        self.fee_key.secret().decrypt_u32(&ciphertext).unwrap()
    }

    fn withheld_ciphertext(&self, account: &Pubkey) -> ElGamalCiphertext {
        let data = self.chain.svm.get_account(account).unwrap().data;
        let state = StateWithExtensions::<TokenAccountState>::unpack(&data).unwrap();
        state.get_extension::<ConfidentialTransferFeeAmount>().unwrap().withheld_amount.try_into().unwrap()
    }

    /// Verify a proof into a context-state account. A transfer with fee needs
    /// five proofs, which do not fit in one 1,232-byte transaction.
    fn stage_proof<T, U>(&mut self, kind: ProofInstruction, proof: &T) -> Pubkey
    where
        T: bytemuck::Pod + ZkProofData<U>,
        U: bytemuck::Pod,
    {
        let context = Keypair::new();
        let create = self.chain.create(&context, std::mem::size_of::<ProofContextState<U>>(), &ZK_PROGRAM);
        self.chain.send(&[create], &[&context]);
        let payer = self.chain.payer.pubkey();
        let verify = kind.encode_verify_proof(
            Some(ContextStateInfo { context_state_account: &context.pubkey(), context_state_authority: &payer }),
            proof,
        );
        self.chain.send(&[ComputeBudgetInstruction::set_compute_unit_limit(1_400_000), verify], &[]);
        context.pubkey()
    }

    fn close_contexts(&mut self, contexts: &[Pubkey]) {
        let payer = self.chain.payer.pubkey();
        let ixs: Vec<Instruction> = contexts
            .iter()
            .map(|context| close_context_state(ContextStateInfo { context_state_account: context, context_state_authority: &payer }, &payer))
            .collect();
        self.chain.send(&ixs, &[]);
    }

    /// The band authorizes a confidential payment. Proof generation fails, and
    /// nothing is sent, when the band's private balance cannot cover it.
    fn prepare_payment(&mut self, band: &Holder, professional: &Holder, amount: u64) -> Result<Payment, String> {
        let ct = self.ct(&band.account);
        let available: ElGamalCiphertext = ct.available_balance.try_into().unwrap();
        let decryptable: AeCiphertext = ct.decryptable_available_balance.try_into().unwrap();
        let destination: ElGamalPubkey = self.ct(&professional.account).elgamal_pubkey.try_into().unwrap();
        let proofs = transfer_with_fee_split_proof_data(
            &available,
            &decryptable,
            amount,
            &band.elgamal,
            &band.aes,
            &destination,
            None,
            self.fee_key.pubkey(),
            FEE_BASIS_POINTS,
            RECIPIENT_FEE,
        )
        .map_err(|error| format!("{error:?}"))?;

        let equality = self.stage_proof(ProofInstruction::VerifyCiphertextCommitmentEquality, &proofs.equality_proof_data);
        let validity = self.stage_proof(
            ProofInstruction::VerifyBatchedGroupedCiphertext3HandlesValidity,
            &proofs.transfer_amount_ciphertext_validity_proof_data_with_ciphertext.proof_data,
        );
        let percentage = self.stage_proof(ProofInstruction::VerifyPercentageWithCap, &proofs.percentage_with_cap_proof_data);
        let fee_validity = self.stage_proof(
            ProofInstruction::VerifyBatchedGroupedCiphertext2HandlesValidity,
            &proofs.fee_ciphertext_validity_proof_data,
        );
        let range = self.stage_proof(ProofInstruction::VerifyBatchedRangeProofU256, &proofs.range_proof_data);

        let current = band.aes.decrypt(&decryptable).unwrap();
        let ixs = ct_ix::transfer_with_fee(
            &TOKEN_2022,
            &band.account,
            &self.private_mint,
            &professional.account,
            &band.aes.encrypt(current - amount).into(),
            &proofs.transfer_amount_ciphertext_validity_proof_data_with_ciphertext.ciphertext_lo,
            &proofs.transfer_amount_ciphertext_validity_proof_data_with_ciphertext.ciphertext_hi,
            &band.owner.pubkey(),
            &[],
            ProofLocation::ContextStateAccount(&equality),
            ProofLocation::ContextStateAccount(&validity),
            ProofLocation::ContextStateAccount(&percentage),
            ProofLocation::ContextStateAccount(&fee_validity),
            ProofLocation::ContextStateAccount(&range),
        )
        .unwrap();
        let tx = self.chain.sign(&ixs, &[&band.owner]);
        Ok(Payment { ixs, tx, contexts: vec![equality, validity, percentage, fee_validity, range] })
    }

    /// Prepare, submit and clean up one payment.
    fn pay(&mut self, band: &Holder, professional: &Holder, amount: u64) {
        let payment = self.prepare_payment(band, professional, amount).unwrap();
        self.chain.submit(payment.tx).unwrap();
        self.close_contexts(&payment.contexts);
    }

    /// Greenroom withdraws the encrypted fee withheld on `source` into its own
    /// confidential account. Returns the amount, which only Greenroom can read.
    fn collect_fee(&mut self, greenroom_account: &Holder, source: &Pubkey) -> u64 {
        let withheld = self.withheld_ciphertext(source);
        let fee = self.fee_key.secret().decrypt_u32(&withheld).unwrap();
        let opening = PedersenOpening::new_rand();
        let destination = greenroom_account.elgamal.pubkey();
        let credited = destination.encrypt_with(fee, &opening);
        let proof = build_ciphertext_ciphertext_equality_proof_data(&self.fee_key, destination, &withheld, &credited, &opening, fee).unwrap();
        let new_balance = self.available(greenroom_account) + fee;
        let ixs = fee_ix::withdraw_withheld_tokens_from_accounts(
            &TOKEN_2022,
            &self.private_mint,
            &greenroom_account.account,
            &greenroom_account.aes.encrypt(new_balance).into(),
            &self.greenroom.pubkey(),
            &[],
            &[source],
            ProofLocation::InstructionOffset(NonZeroI8::new(1).unwrap(), &proof),
        )
        .unwrap();
        let greenroom = self.greenroom.insecure_clone();
        self.chain.send(&ixs, &[&greenroom]);
        fee
    }
}

struct Payment {
    ixs: Vec<Instruction>,
    tx: Transaction,
    contexts: Vec<Pubkey>,
}

/// Pending balances are kept as a 16-bit low and a 32-bit high ciphertext so
/// decryption stays a small discrete-log search.
fn pending_with(ct: &ConfidentialTransferAccount, secret: &zk::encryption::elgamal::ElGamalSecretKey) -> Option<u64> {
    let lo: ElGamalCiphertext = ct.pending_balance_lo.try_into().unwrap();
    let hi: ElGamalCiphertext = ct.pending_balance_hi.try_into().unwrap();
    Some(secret.decrypt_u32(&lo)? + (secret.decrypt_u32(&hi)? << 16))
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|window| window == needle)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[test]
fn private_usdc_is_backed_one_to_one_by_usdc() {
    let mut world = World::new();
    let band = world.holder(1_000 * USDC);

    let wrap = world.wrap_ix(&band, world.usdc_mint, 1_000 * USDC);
    world.chain.send(&[wrap], &[&band.owner]);
    assert_eq!(world.chain.token_amount(&world.vault), 1_000 * USDC);
    assert_eq!(world.chain.token_amount(&band.account), 1_000 * USDC);
    assert_eq!(world.chain.supply(&world.private_mint), 1_000 * USDC);

    let unwrap = world.unwrap_ix(&band.owner, &band, band.usdc, 250 * USDC);
    world.chain.send(&[unwrap], &[&band.owner]);
    assert_eq!(world.chain.token_amount(&world.vault), 750 * USDC);
    assert_eq!(world.chain.token_amount(&band.usdc), 250 * USDC);
    assert_eq!(world.chain.supply(&world.private_mint), 750 * USDC);

    // A look-alike "USDC" cannot mint private USDC: the PDA is derived from the
    // real USDC mint, so the mint authority check fails.
    let fake_mint = Keypair::new();
    let create = world.chain.create(&fake_mint, 82, &TOKEN);
    let issuer = world.usdc_issuer.insecure_clone();
    world.chain.send(&[create, initialize_mint2(&TOKEN, &fake_mint.pubkey(), &issuer.pubkey(), None, DECIMALS).unwrap()], &[&fake_mint]);
    let forged = world.wrap_ix(&band, fake_mint.pubkey(), USDC);
    let error = world.chain.try_send(&[forged], &[&band.owner]).unwrap_err();
    assert!(error.contains("ConstraintSeeds"), "{error}");

    // Only the owner can burn private USDC to redeem it.
    let venue = world.holder(0);
    let theft = world.unwrap_ix(&venue.owner, &band, venue.usdc, 100 * USDC);
    let error = world.chain.try_send(&[theft], &[&venue.owner]).unwrap_err();
    assert!(error.contains("ConstraintTokenOwner"), "{error}");
    assert_eq!(world.chain.token_amount(&world.vault), 750 * USDC);
    assert_eq!(world.chain.supply(&world.private_mint), 750 * USDC);
}

#[test]
fn crew_004_and_008_professional_receives_149_99_and_greenroom_collects_0_01() {
    let mut world = World::new();
    let band = world.holder(1_000 * USDC);
    let professional = world.holder(0);
    let greenroom_account = world.holder(0);
    world.fund_privately(&band, 1_000 * USDC);
    assert_eq!(world.available(&band), 1_000 * USDC);

    world.pay(&band, &professional, GROSS);

    // The band pays the gross 150.00.
    assert_eq!(world.available(&band), 1_000 * USDC - GROSS);
    // The professional needed no balance beforehand and receives 149.99.
    assert_eq!(world.pending(&professional), NET);
    world.apply_pending(&professional);
    assert_eq!(world.available(&professional), NET);
    // The 0.01 fee is withheld from the professional's receipt, encrypted to Greenroom.
    assert_eq!(world.withheld(&professional.account), RECIPIENT_FEE);
    let withheld = world.withheld_ciphertext(&professional.account);
    assert_ne!(professional.elgamal.secret().decrypt_u32(&withheld), Some(RECIPIENT_FEE));

    // Greenroom collects exactly one fee of 0.01.
    assert_eq!(world.collect_fee(&greenroom_account, &professional.account), RECIPIENT_FEE);
    assert_eq!(world.available(&greenroom_account), RECIPIENT_FEE);
    assert_eq!(world.withheld(&professional.account), 0);
    assert_eq!(GROSS, NET + RECIPIENT_FEE);

    // Outside the show escrow: no payment transaction references it.
    let escrow = SHOW_ESCROW.parse::<Pubkey>().unwrap();
    assert!(world.chain.messages.iter().all(|message| !contains(message, escrow.as_ref())));
}

#[test]
fn crew_005_venue_and_public_cannot_read_or_infer_the_amount() {
    let mut world = World::new();
    let band = world.holder(1_000 * USDC);
    let professional = world.holder(0);
    let venue = world.holder(0);
    let greenroom_account = world.holder(0);
    // Funding is public, but it is a lump sum, not the payment amount.
    world.fund_privately(&band, 1_000 * USDC);

    let first_message = world.chain.messages.len();
    let first_log = world.chain.logs.len();
    let vault_before = world.chain.token_amount(&world.vault);
    let supply_before = world.chain.supply(&world.private_mint);

    world.pay(&band, &professional, GROSS);
    world.apply_pending(&professional);
    world.collect_fee(&greenroom_account, &professional.account);

    // The scan below does detect plaintext amounts: the public funding
    // transaction carries the 1,000.00 USDC lump sum in the clear.
    let lump_sum = (1_000 * USDC).to_le_bytes();
    assert!(world.chain.messages[..first_message].iter().any(|message| contains(message, &lump_sum)));

    // Neither the gross 150.00 nor the net 149.99 appears in any transaction
    // of the payment, nor in any program log.
    for amount in [GROSS, NET] {
        let bytes = amount.to_le_bytes();
        for message in &world.chain.messages[first_message..] {
            assert!(!contains(message, &bytes), "a transaction reveals {amount}");
        }
        for log in &world.chain.logs[first_log..] {
            assert!(!log.contains(&amount.to_string()), "a log reveals {amount}: {log}");
        }
    }
    // No public balance moves: token-account amounts, the vault and the supply are unchanged.
    for holder in [&band, &professional, &greenroom_account] {
        assert_eq!(world.chain.token_amount(&holder.account), 0);
    }
    assert_eq!(world.chain.token_amount(&world.vault), vault_before);
    assert_eq!(world.chain.supply(&world.private_mint), supply_before);
    // Nor does any account's raw data hold the amounts in the clear.
    for account in [band.account, professional.account, greenroom_account.account, world.private_mint] {
        let data = world.chain.svm.get_account(&account).unwrap().data;
        assert!(!contains(&data, &GROSS.to_le_bytes()) && !contains(&data, &NET.to_le_bytes()));
    }

    // The venue's own keys cannot decrypt the professional's balance.
    let ct = world.ct(&professional.account);
    let available: ElGamalCiphertext = ct.available_balance.try_into().unwrap();
    assert_ne!(venue.elgamal.secret().decrypt_u32(&available), Some(NET));

    // The band and the professional can verify the exact amounts with their own keys.
    assert_eq!(1_000 * USDC - world.available(&band), GROSS);
    assert_eq!(world.available(&professional), NET);
    assert_eq!(world.available(&greenroom_account), RECIPIENT_FEE);
}

#[test]
fn crew_006_and_008_insufficient_funds_move_nothing_and_charge_no_fee() {
    let mut world = World::new();
    let band = world.holder(100 * USDC);
    let professional = world.holder(0);
    world.fund_privately(&band, 100 * USDC);
    let sent = world.chain.messages.len();

    let attempt = world.prepare_payment(&band, &professional, GROSS);
    assert!(attempt.is_err_and(|error| error.contains("NotEnoughFunds")));

    // No transaction was sent; the full 150.00 stays unpaid.
    assert_eq!(world.chain.messages.len(), sent);
    assert_eq!(world.available(&band), 100 * USDC);
    assert_eq!(world.pending(&professional), 0);
    assert_eq!(world.available(&professional), 0);
    assert_eq!(world.withheld(&professional.account), 0);
}

#[test]
fn crew_007_retrying_a_payment_pays_once_with_one_fee() {
    let mut world = World::new();
    let band = world.holder(1_000 * USDC);
    let professional = world.holder(0);
    world.fund_privately(&band, 1_000 * USDC);

    let payment = world.prepare_payment(&band, &professional, GROSS).unwrap();
    world.chain.submit(payment.tx.clone()).unwrap();

    // The same signed transaction again: the network refuses a duplicate.
    let error = world.chain.submit(payment.tx.clone()).unwrap_err();
    assert!(error.starts_with("AlreadyProcessed"), "{error}");

    // The same authorization re-signed later: its proofs describe the band's
    // balance before the payment, so Token-2022 rejects it.
    world.chain.svm.expire_blockhash();
    let replay = world.chain.sign(&payment.ixs, &[&band.owner]);
    assert_ne!(replay.signatures[0], payment.tx.signatures[0]);
    let error = world.chain.submit(replay).unwrap_err();
    assert!(error.contains("Balance mismatch"), "{error}");
    world.close_contexts(&payment.contexts);

    // One payment and one fee.
    assert_eq!(world.available(&band), 1_000 * USDC - GROSS);
    assert_eq!(world.pending(&professional), NET);
    assert_eq!(world.withheld(&professional.account), RECIPIENT_FEE);
}

#[test]
fn a_tampered_payment_proof_is_rejected() {
    let mut world = World::new();
    let band = world.holder(1_000 * USDC);
    let professional = world.holder(0);
    world.fund_privately(&band, 1_000 * USDC);

    let ct = world.ct(&band.account);
    let available: ElGamalCiphertext = ct.available_balance.try_into().unwrap();
    let decryptable: AeCiphertext = ct.decryptable_available_balance.try_into().unwrap();
    let destination: ElGamalPubkey = world.ct(&professional.account).elgamal_pubkey.try_into().unwrap();
    let proofs = transfer_with_fee_split_proof_data(
        &available, &decryptable, GROSS, &band.elgamal, &band.aes, &destination, None,
        world.fee_key.pubkey(), FEE_BASIS_POINTS, RECIPIENT_FEE,
    )
    .unwrap();

    // Flip one bit in the fee proof: it no longer proves the 0.01 fee.
    let mut tampered = proofs.percentage_with_cap_proof_data;
    let bytes = bytemuck::bytes_of_mut(&mut tampered);
    let last = bytes.len() - 1;
    bytes[last] ^= 1;
    let verify = ProofInstruction::VerifyPercentageWithCap.encode_verify_proof(None, &tampered);
    let error = world.chain.try_send(&[ComputeBudgetInstruction::set_compute_unit_limit(1_400_000), verify], &[]).unwrap_err();
    assert!(error.contains("proof verification failed"), "{error}");
}
