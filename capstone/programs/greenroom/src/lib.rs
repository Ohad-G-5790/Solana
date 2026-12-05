//! Greenroom's USDC show escrow. Professional payments are a separate app flow.
#![allow(unexpected_cfgs)]

pub mod constants;
pub mod error;
pub mod escrow;
pub mod events;
pub mod instructions;
pub mod spec_policy;
pub mod state;

use anchor_lang::prelude::*;
use error::EscrowError;
pub use escrow::*;
pub use instructions::*;

declare_id!("GWbtjdfjKuSt22xNEiXg91F3gTey4UTMzTKeo3JLnytp");

#[program]
pub mod greenroom {
    use super::*;

    pub fn initialize_escrow(
        ctx: Context<InitializeEscrow>,
        greenroom: Pubkey,
        processor: Pubkey,
    ) -> Result<()> {
        require!(
            greenroom != Pubkey::default() && processor != Pubkey::default(),
            EscrowError::Terms
        );
        ctx.accounts.config.set_inner(EscrowConfig {
            mint: ctx.accounts.mint.key(),
            greenroom,
            processor,
        });
        Ok(())
    }

    pub fn register_band(ctx: Context<RegisterBand>, name: String, genre: String) -> Result<()> {
        instructions::register_band::handle_register_band(ctx, name, genre)
    }

    pub fn rename_band(ctx: Context<RenameBand>, name: String) -> Result<()> {
        instructions::rename_band::handle_rename_band(ctx, name)
    }

    pub fn register_venue(
        ctx: Context<RegisterVenue>,
        name: String,
        city: String,
        lat_e6: i32,
        lng_e6: i32,
        capacity: u32,
        time_zone: String,
    ) -> Result<()> {
        instructions::register_venue::handle_register_venue(
            ctx, name, city, lat_e6, lng_e6, capacity, time_zone,
        )
    }

    pub fn create_tour(
        ctx: Context<CreateTour>,
        tour_id: u32,
        name: String,
        region: String,
        starts_at: i64,
        ends_at: i64,
    ) -> Result<()> {
        instructions::create_tour::handle_create_tour(
            ctx, tour_id, name, region, starts_at, ends_at,
        )
    }

    pub fn propose_show(ctx: Context<ProposeEscrow>, terms: ShowTerms) -> Result<()> {
        escrow::propose(ctx, terms)
    }
    pub fn accept_show(ctx: Context<AcceptEscrow>, door_staff: Pubkey) -> Result<()> {
        escrow::accept(ctx, door_staff)
    }
    pub fn reject_show(ctx: Context<RejectEscrow>) -> Result<()> {
        escrow::reject(ctx)
    }
    pub fn expire_show(ctx: Context<ProposalVault>) -> Result<()> {
        escrow::expire(ctx)
    }
    pub fn buy_ticket(ctx: Context<BuyEscrow>, quantity: u16) -> Result<()> {
        escrow::buy(ctx, quantity)
    }
    pub fn check_threshold(ctx: Context<ProcessEscrow>) -> Result<()> {
        escrow::threshold(ctx)
    }
    pub fn cancel_show(ctx: Context<CancelEscrow>) -> Result<()> {
        escrow::cancel(ctx)
    }
    pub fn confirm_played(ctx: Context<ConfirmEscrow>) -> Result<()> {
        escrow::confirm(ctx)
    }
    pub fn record_check_in(
        ctx: Context<CheckIn>,
        purchase_index: u8,
        ticket_index: u16,
    ) -> Result<()> {
        escrow::scan(ctx, purchase_index, ticket_index)
    }
    pub fn finalize_show(ctx: Context<ProcessEscrow>) -> Result<()> {
        escrow::finalize(ctx)
    }
    pub fn refund_ticket(ctx: Context<RefundEscrow>, purchase_index: u8) -> Result<()> {
        escrow::refund_purchase(ctx, purchase_index)
    }
    pub fn settle_show(ctx: Context<SettleEscrow>) -> Result<()> {
        escrow::settle(ctx)
    }
    pub fn close_vault(ctx: Context<CloseEscrowVault>) -> Result<()> {
        escrow::reclaim(ctx)
    }
    pub fn close_purchase(ctx: Context<CloseEscrowPurchase>) -> Result<()> {
        escrow::reclaim_purchase(ctx)
    }
    pub fn fund_scan_budget(ctx: Context<FundScanBudget>) -> Result<()> {
        escrow::fund_scan(ctx)
    }
}
