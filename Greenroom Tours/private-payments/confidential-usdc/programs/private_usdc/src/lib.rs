//! Greenroom private USDC: the confidential payment method for professional
//! payments (REQ-CREW-004 to 008, APP-01). It sits outside the public show
//! escrow; no escrow account or payout is involved.
//!
//! Circle's USDC is a classic SPL token and cannot hold confidential balances,
//! so this program issues a Token-2022 "private USDC" backed 1:1 by USDC in a
//! vault. The PDA `["authority", usdc_mint, private_mint]` owns the vault and is
//! the private mint's only mint authority, so private USDC exists only against
//! deposited USDC and can always be redeemed.
//!
//! Greenroom creates the private mint with three Token-2022 extensions:
//! - TransferFeeConfig: 100% capped at 10,000 base units, so every transfer
//!   withholds exactly 0.01 from the amount the recipient receives (REQ-CREW-008);
//! - ConfidentialTransferMint: balances and transfer amounts are ElGamal
//!   ciphertexts, with zero-knowledge proofs for every move (REQ-CREW-005);
//! - ConfidentialTransferFeeConfig: the withheld fee is encrypted to Greenroom's
//!   ElGamal key, so only Greenroom can read and collect it.
//!
//! The band pays the professional with Token-2022's own confidential
//! `TransferWithFee`; this program only moves value between USDC and private USDC.

use anchor_lang::prelude::*;
use anchor_spl::token::Token;
use anchor_spl::token_2022::Token2022;
use anchor_spl::token_interface::{self, Burn, Mint, MintTo, TokenAccount, TransferChecked};

declare_id!("3pUenYL6tDUsDrKrfH9ovY483kYi1PDGtmACtQbgH1yw");

pub const AUTHORITY_SEED: &[u8] = b"authority";

#[program]
pub mod private_usdc {
    use super::*;

    /// Move USDC into the vault and mint the same amount of private USDC to a
    /// Token-2022 account. The minted amount is public until the owner deposits
    /// it into the account's confidential balance.
    pub fn wrap_usdc(ctx: Context<WrapUsdc>, amount: u64) -> Result<()> {
        require!(amount > 0, PrivateUsdcError::Amount);
        let a = &ctx.accounts;
        token_interface::transfer_checked(
            CpiContext::new(
                a.usdc_token_program.key(),
                TransferChecked {
                    from: a.user_usdc.to_account_info(),
                    mint: a.usdc_mint.to_account_info(),
                    to: a.vault.to_account_info(),
                    authority: a.user.to_account_info(),
                },
            ),
            amount,
            a.usdc_mint.decimals,
        )?;
        let (usdc, private) = (a.usdc_mint.key(), a.private_mint.key());
        let seeds: &[&[u8]] = &[AUTHORITY_SEED, usdc.as_ref(), private.as_ref(), &[ctx.bumps.authority]];
        token_interface::mint_to(
            CpiContext::new_with_signer(
                a.private_token_program.key(),
                MintTo {
                    mint: a.private_mint.to_account_info(),
                    to: a.user_private.to_account_info(),
                    authority: a.authority.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )
    }

    /// Burn private USDC from the owner's public Token-2022 balance and release
    /// the same amount of USDC from the vault.
    pub fn unwrap_usdc(ctx: Context<UnwrapUsdc>, amount: u64) -> Result<()> {
        require!(amount > 0, PrivateUsdcError::Amount);
        let a = &ctx.accounts;
        token_interface::burn(
            CpiContext::new(
                a.private_token_program.key(),
                Burn {
                    mint: a.private_mint.to_account_info(),
                    from: a.user_private.to_account_info(),
                    authority: a.user.to_account_info(),
                },
            ),
            amount,
        )?;
        let (usdc, private) = (a.usdc_mint.key(), a.private_mint.key());
        let seeds: &[&[u8]] = &[AUTHORITY_SEED, usdc.as_ref(), private.as_ref(), &[ctx.bumps.authority]];
        token_interface::transfer_checked(
            CpiContext::new_with_signer(
                a.usdc_token_program.key(),
                TransferChecked {
                    from: a.vault.to_account_info(),
                    mint: a.usdc_mint.to_account_info(),
                    to: a.user_usdc.to_account_info(),
                    authority: a.authority.to_account_info(),
                },
                &[seeds],
            ),
            amount,
            a.usdc_mint.decimals,
        )
    }
}

#[derive(Accounts)]
pub struct WrapUsdc<'info> {
    pub user: Signer<'info>,
    #[account(mint::token_program = usdc_token_program)]
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        mint::token_program = private_token_program,
        mint::authority = authority,
        constraint = private_mint.decimals == usdc_mint.decimals @ PrivateUsdcError::Decimals,
    )]
    pub private_mint: InterfaceAccount<'info, Mint>,
    /// CHECK: PDA that owns the USDC vault and is the private mint's authority.
    #[account(seeds = [AUTHORITY_SEED, usdc_mint.key().as_ref(), private_mint.key().as_ref()], bump)]
    pub authority: UncheckedAccount<'info>,
    #[account(mut, token::mint = usdc_mint, token::authority = authority, token::token_program = usdc_token_program)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = usdc_mint, token::authority = user, token::token_program = usdc_token_program)]
    pub user_usdc: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = private_mint, token::token_program = private_token_program)]
    pub user_private: InterfaceAccount<'info, TokenAccount>,
    pub usdc_token_program: Program<'info, Token>,
    pub private_token_program: Program<'info, Token2022>,
}

#[derive(Accounts)]
pub struct UnwrapUsdc<'info> {
    pub user: Signer<'info>,
    #[account(mint::token_program = usdc_token_program)]
    pub usdc_mint: InterfaceAccount<'info, Mint>,
    #[account(
        mut,
        mint::token_program = private_token_program,
        mint::authority = authority,
        constraint = private_mint.decimals == usdc_mint.decimals @ PrivateUsdcError::Decimals,
    )]
    pub private_mint: InterfaceAccount<'info, Mint>,
    /// CHECK: PDA that owns the USDC vault and is the private mint's authority.
    #[account(seeds = [AUTHORITY_SEED, usdc_mint.key().as_ref(), private_mint.key().as_ref()], bump)]
    pub authority: UncheckedAccount<'info>,
    #[account(mut, token::mint = usdc_mint, token::authority = authority, token::token_program = usdc_token_program)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = usdc_mint, token::token_program = usdc_token_program)]
    pub user_usdc: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = private_mint, token::authority = user, token::token_program = private_token_program)]
    pub user_private: InterfaceAccount<'info, TokenAccount>,
    pub usdc_token_program: Program<'info, Token>,
    pub private_token_program: Program<'info, Token2022>,
}

#[error_code]
pub enum PrivateUsdcError {
    #[msg("Enter an amount above zero.")]
    Amount,
    #[msg("The private mint must use the same decimals as USDC.")]
    Decimals,
}
