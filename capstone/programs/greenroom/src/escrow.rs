use crate::error::EscrowError;
use crate::{
    spec_policy as policy,
    state::{BandProfile, Tour, VenueProfile},
};
use anchor_lang::prelude::*;
use anchor_spl::token::{self, CloseAccount, Mint, Token, TokenAccount, TransferChecked};

#[account]
#[derive(InitSpace)]
pub struct EscrowConfig {
    pub mint: Pubkey,
    pub greenroom: Pubkey,
    pub processor: Pubkey,
}

#[derive(Accounts)]
pub struct InitializeEscrow<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ EscrowError::Unauthorized)]
    pub program: Program<'info, crate::program::Greenroom>,
    #[account(constraint = program_data.upgrade_authority_address == Some(authority.key()) @ EscrowError::Unauthorized)]
    pub program_data: Account<'info, ProgramData>,
    #[account(init, payer = authority, space = 8 + EscrowConfig::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, EscrowConfig>,
    #[account(constraint = mint.decimals == 6 @ EscrowError::Terms)]
    pub mint: Account<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ShowTerms {
    pub show_date: u32,
    pub venue_time_zone: String,
    pub online_minute: Option<u16>,
    pub utc_offsets: [i32; 6],
    pub price: u64,
    pub capacity: u32,
    pub band_bps: u16,
    pub venue_bps: u16,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum Lifecycle {
    Proposed,
    OnSale,
    SalesConfirmed,
    Played,
    Cancelled,
    Settled,
}

#[account]
#[derive(InitSpace)]
pub struct EscrowShow {
    pub tour: Pubkey,
    pub band_profile: Pubkey,
    pub venue_profile: Pubkey,
    pub band: Pubkey,
    pub venue: Pubkey,
    pub door_staff: Pubkey,
    pub show_date: u32,
    #[max_len(64)]
    pub venue_time_zone: String,
    pub proposed_at: i64,
    pub expires_at: i64,
    pub booking_cutoff: i64,
    pub target_cutoff: i64,
    pub online_close: i64,
    pub show_start: i64,
    pub show_end: i64,
    pub finalize_at: i64,
    pub price: u64,
    pub capacity: u32,
    pub venue_bps: u16,
    pub sold: u32,
    pub scanned: u32,
    pub collected: u64,
    pub outstanding: u64,
    pub disbursed: u64,
    pub band_confirmed: bool,
    pub venue_confirmed: bool,
    pub scan_budget_funded: bool,
    pub scan_remaining: u64,
    pub scan_rent_payer: Pubkey,
    pub vault_closed: bool,
    pub lifecycle: Lifecycle,
    pub bump: u8,
}

impl EscrowShow {
    fn seeds<'a>(&'a self, date: &'a [u8; 4], bump: &'a [u8; 1]) -> [&'a [u8]; 5] {
        [
            b"show",
            self.tour.as_ref(),
            self.venue_profile.as_ref(),
            date,
            bump,
        ]
    }

    fn disburse(&mut self, amount: u64) -> Result<()> {
        self.outstanding = self
            .outstanding
            .checked_sub(amount)
            .ok_or(EscrowError::Math)?;
        self.disbursed = self
            .disbursed
            .checked_add(amount)
            .ok_or(EscrowError::Math)?;
        Ok(())
    }
}

#[account]
#[derive(InitSpace)]
pub struct PairCooldown {
    pub band_profile: Pubkey,
    pub venue_profile: Pubkey,
    pub blocked_until: i64,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Purchase {
    pub show: Pubkey,
    pub buyer: Pubkey,
    pub storage_payer: Pubkey,
    pub total_bought: u16,
    #[max_len(10)]
    pub entries: Vec<PurchaseEntry>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct PurchaseEntry {
    pub quantity: u16,
    pub principal: u64,
    pub scan_mask: u16,
    pub refunded: bool,
}

#[derive(Accounts)]
pub struct ActionFee<'info> {
    pub fee_payer: Signer<'info>,
    #[account(seeds = [b"config"], bump, has_one = mint)]
    pub config: Account<'info, EscrowConfig>,
    pub mint: Account<'info, Mint>,
    #[account(mut, token::mint = mint, token::authority = fee_payer, constraint = fee_source.key() != fee_destination.key() @ EscrowError::Account)]
    pub fee_source: Account<'info, TokenAccount>,
    #[account(mut, token::mint = mint, token::authority = config.greenroom, address = anchor_spl::associated_token::get_associated_token_address(&config.greenroom, &mint.key()))]
    pub fee_destination: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

impl<'info> ActionFee<'info> {
    fn charge(&self) -> Result<()> {
        transfer(
            self.token_program.to_account_info(),
            self.mint.to_account_info(),
            self.fee_source.to_account_info(),
            self.fee_destination.to_account_info(),
            self.fee_payer.to_account_info(),
            policy::ACTION_FEE,
            &[],
        )
    }
}

fn transfer<'info>(
    token_program: AccountInfo<'info>,
    mint: AccountInfo<'info>,
    from: AccountInfo<'info>,
    to: AccountInfo<'info>,
    authority: AccountInfo<'info>,
    amount: u64,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    require_keys_neq!(*from.key, *to.key, EscrowError::Account);
    token::transfer_checked(
        CpiContext::new_with_signer(
            *token_program.key,
            TransferChecked {
                from,
                mint,
                to,
                authority,
            },
            seeds,
        ),
        amount,
        6,
    )
}

fn close_token<'info>(
    token_program: AccountInfo<'info>,
    account: AccountInfo<'info>,
    destination: AccountInfo<'info>,
    authority: AccountInfo<'info>,
    seeds: &[&[&[u8]]],
) -> Result<()> {
    token::close_account(CpiContext::new_with_signer(
        *token_program.key,
        CloseAccount {
            account,
            destination,
            authority,
        },
        seeds,
    ))
}

fn check_cooldown(info: &AccountInfo, band: Pubkey, venue: Pubkey, now: i64) -> Result<()> {
    let (key, _) =
        Pubkey::find_program_address(&[b"cooldown", band.as_ref(), venue.as_ref()], &crate::ID);
    require_keys_eq!(*info.key, key, EscrowError::Account);
    if info.owner == &crate::ID {
        let data = info.try_borrow_data()?;
        let cooldown = PairCooldown::try_deserialize(&mut &data[..])?;
        require!(
            cooldown.band_profile == band && cooldown.venue_profile == venue,
            EscrowError::Account
        );
        require!(now >= cooldown.blocked_until, EscrowError::Cooldown);
    } else {
        require!(
            info.owner == &anchor_lang::system_program::ID && info.data_is_empty(),
            EscrowError::Account
        );
    }
    Ok(())
}

#[derive(Accounts)]
#[instruction(terms: ShowTerms)]
pub struct ProposeEscrow<'info> {
    #[account(mut)]
    pub band: Signer<'info>,
    #[account(seeds = [b"band", band.key().as_ref()], bump = band_profile.bump, constraint = band_profile.authority == band.key())]
    pub band_profile: Account<'info, BandProfile>,
    #[account(seeds = [b"venue", venue_profile.authority.as_ref()], bump = venue_profile.bump)]
    pub venue_profile: Account<'info, VenueProfile>,
    #[account(has_one = band_profile, seeds = [b"tour", band_profile.key().as_ref(), &tour.tour_id.to_le_bytes()], bump = tour.bump)]
    pub tour: Account<'info, Tour>,
    /// CHECK: The canonical pair address and data are checked in the handler.
    pub pair_cooldown: UncheckedAccount<'info>,
    #[account(init, payer = band, space = 8 + EscrowShow::INIT_SPACE, seeds = [b"show", tour.key().as_ref(), venue_profile.key().as_ref(), &terms.show_date.to_le_bytes()], bump)]
    pub show: Account<'info, EscrowShow>,
    pub fee: ActionFee<'info>,
    #[account(address = fee.mint.key())]
    pub mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    #[account(init, payer = band, seeds = [b"vault", show.key().as_ref()], bump, token::mint = mint, token::authority = show)]
    pub vault: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
}

pub fn propose(ctx: Context<ProposeEscrow>, terms: ShowTerms) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    let t = policy::cutoffs(terms.show_date, terms.online_minute, terms.utc_offsets)
        .ok_or(EscrowError::Terms)?;
    require!(
        terms.venue_time_zone == a.venue_profile.time_zone,
        EscrowError::Terms
    );
    require!(
        now < t.booking && t.show_start >= a.tour.starts_at && t.show_start <= a.tour.ends_at,
        EscrowError::Time
    );
    require!(
        terms.price > policy::ACTION_FEE
            && terms.capacity > 0
            && terms.capacity <= a.venue_profile.capacity,
        EscrowError::Terms
    );
    require!(
        terms.band_bps > 0
            && terms.venue_bps > 0
            && u32::from(terms.band_bps) + u32::from(terms.venue_bps) == 9000,
        EscrowError::Terms
    );
    let band = a.band.key();
    let venue = a.venue_profile.authority;
    require!(
        band != venue && band != a.fee.config.greenroom && venue != a.fee.config.greenroom,
        EscrowError::Terms
    );
    check_cooldown(
        &a.pair_cooldown,
        a.band_profile.key(),
        a.venue_profile.key(),
        now,
    )?;
    a.fee.charge()?;
    a.show.set_inner(EscrowShow {
        tour: a.tour.key(),
        band_profile: a.band_profile.key(),
        venue_profile: a.venue_profile.key(),
        band,
        venue,
        door_staff: Pubkey::default(),
        show_date: terms.show_date,
        venue_time_zone: terms.venue_time_zone,
        proposed_at: now,
        expires_at: policy::proposal_expiry(now, t.booking).ok_or(EscrowError::Math)?,
        booking_cutoff: t.booking,
        target_cutoff: t.target,
        online_close: t.online_close,
        show_start: t.show_start,
        show_end: t.show_end,
        finalize_at: t.finalize,
        price: terms.price,
        capacity: terms.capacity,
        venue_bps: terms.venue_bps,
        sold: 0,
        scanned: 0,
        collected: 0,
        outstanding: 0,
        disbursed: 0,
        band_confirmed: false,
        venue_confirmed: false,
        scan_budget_funded: false,
        scan_remaining: 0,
        scan_rent_payer: Pubkey::default(),
        vault_closed: false,
        lifecycle: Lifecycle::Proposed,
        bump: ctx.bumps.show,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct AcceptEscrow<'info> {
    pub venue: Signer<'info>,
    #[account(mut, has_one = venue)]
    pub show: Account<'info, EscrowShow>,
    /// CHECK: The canonical pair address and data are checked in the handler.
    pub pair_cooldown: UncheckedAccount<'info>,
    pub fee: ActionFee<'info>,
}

pub fn accept(ctx: Context<AcceptEscrow>, door_staff: Pubkey) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    require!(a.show.lifecycle == Lifecycle::Proposed, EscrowError::State);
    require!(now < a.show.expires_at, EscrowError::Time);
    require!(door_staff != Pubkey::default(), EscrowError::Terms);
    check_cooldown(
        &a.pair_cooldown,
        a.show.band_profile,
        a.show.venue_profile,
        now,
    )?;
    a.fee.charge()?;
    a.show.door_staff = door_staff;
    a.show.lifecycle = Lifecycle::OnSale;
    Ok(())
}

#[derive(Accounts)]
pub struct ProposalVault<'info> {
    #[account(mut, close = band, has_one = band)]
    pub show: Account<'info, EscrowShow>,
    /// CHECK: Recorded band receives only its token surplus and SOL rent.
    #[account(mut)]
    pub band: UncheckedAccount<'info>,
    pub fee: ActionFee<'info>,
    #[account(mut, seeds = [b"vault", show.key().as_ref()], bump, token::mint = fee.mint, token::authority = show)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, dup, token::mint = fee.mint, token::authority = band)]
    pub band_tokens: Account<'info, TokenAccount>,
}

impl<'info> ProposalVault<'info> {
    fn release(&self) -> Result<()> {
        self.fee.charge()?;
        let date = self.show.show_date.to_le_bytes();
        let bump = [self.show.bump];
        let seeds = self.show.seeds(&date, &bump);
        transfer(
            self.fee.token_program.to_account_info(),
            self.fee.mint.to_account_info(),
            self.vault.to_account_info(),
            self.band_tokens.to_account_info(),
            self.show.to_account_info(),
            self.vault.amount,
            &[&seeds],
        )?;
        close_token(
            self.fee.token_program.to_account_info(),
            self.vault.to_account_info(),
            self.band.to_account_info(),
            self.show.to_account_info(),
            &[&seeds],
        )
    }
}

#[derive(Accounts)]
pub struct RejectEscrow<'info> {
    #[account(mut, address = proposal.show.venue)]
    pub venue: Signer<'info>,
    pub proposal: ProposalVault<'info>,
    #[account(init_if_needed, payer = venue, space = 8 + PairCooldown::INIT_SPACE,
        seeds = [b"cooldown", proposal.show.band_profile.as_ref(), proposal.show.venue_profile.as_ref()], bump)]
    pub pair_cooldown: Account<'info, PairCooldown>,
    pub system_program: Program<'info, System>,
}

pub fn reject(ctx: Context<RejectEscrow>) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    require!(
        a.proposal.show.lifecycle == Lifecycle::Proposed,
        EscrowError::State
    );
    require!(now < a.proposal.show.expires_at, EscrowError::Time);
    a.proposal.release()?;
    a.pair_cooldown.set_inner(PairCooldown {
        band_profile: a.proposal.show.band_profile,
        venue_profile: a.proposal.show.venue_profile,
        blocked_until: now
            .checked_add(policy::DECLINE_COOLDOWN)
            .ok_or(EscrowError::Math)?,
        bump: ctx.bumps.pair_cooldown,
    });
    Ok(())
}

pub fn expire(ctx: Context<ProposalVault>) -> Result<()> {
    let a = ctx.accounts;
    require!(a.show.lifecycle == Lifecycle::Proposed, EscrowError::State);
    require!(
        Clock::get()?.unix_timestamp >= a.show.expires_at,
        EscrowError::Time
    );
    a.release()
}

#[derive(Accounts)]
pub struct BuyEscrow<'info> {
    pub buyer: Signer<'info>,
    #[account(mut, address = fee.config.processor)]
    pub processor: Signer<'info>,
    #[account(mut)]
    pub show: Account<'info, EscrowShow>,
    pub fee: ActionFee<'info>,
    #[account(mut, seeds = [b"vault", show.key().as_ref()], bump, token::mint = fee.mint, token::authority = show)]
    pub vault: Account<'info, TokenAccount>,
    #[account(init_if_needed, payer = processor, space = 8 + Purchase::INIT_SPACE, seeds = [b"ticket", show.key().as_ref(), buyer.key().as_ref()], bump)]
    pub purchase: Box<Account<'info, Purchase>>,
    pub system_program: Program<'info, System>,
}

pub fn buy(ctx: Context<BuyEscrow>, quantity: u16) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    let show = &mut a.show;
    require!(
        matches!(
            show.lifecycle,
            Lifecycle::OnSale | Lifecycle::SalesConfirmed
        ),
        EscrowError::State
    );
    require!(
        now < show.online_close
            && (show.lifecycle != Lifecycle::OnSale || now < show.target_cutoff),
        EscrowError::Time
    );
    require_keys_eq!(
        a.fee.fee_payer.key(),
        a.buyer.key(),
        EscrowError::Unauthorized
    );
    let purchase = &mut a.purchase;
    let total = purchase
        .total_bought
        .checked_add(quantity)
        .ok_or(EscrowError::Quantity)?;
    let sold = show
        .sold
        .checked_add(u32::from(quantity))
        .ok_or(EscrowError::Quantity)?;
    require!(
        quantity > 0 && total <= policy::MAX_BUYER_TICKETS && sold <= show.capacity,
        EscrowError::Quantity
    );
    let amount = show
        .price
        .checked_mul(u64::from(quantity))
        .ok_or(EscrowError::Math)?;
    a.fee.charge()?;
    transfer(
        a.fee.token_program.to_account_info(),
        a.fee.mint.to_account_info(),
        a.fee.fee_source.to_account_info(),
        a.vault.to_account_info(),
        a.buyer.to_account_info(),
        amount,
        &[],
    )?;
    if purchase.storage_payer == Pubkey::default() {
        purchase.show = show.key();
        purchase.buyer = a.buyer.key();
        purchase.storage_payer = a.processor.key();
    }
    purchase.total_bought = total;
    purchase.entries.push(PurchaseEntry {
        quantity,
        principal: amount,
        scan_mask: 0,
        refunded: false,
    });
    show.sold = sold;
    show.collected = show
        .collected
        .checked_add(amount)
        .ok_or(EscrowError::Math)?;
    show.outstanding = show
        .outstanding
        .checked_add(amount)
        .ok_or(EscrowError::Math)?;
    Ok(())
}

#[derive(Accounts)]
pub struct ProcessEscrow<'info> {
    #[account(mut)]
    pub show: Account<'info, EscrowShow>,
    pub fee: ActionFee<'info>,
}

pub fn threshold(ctx: Context<ProcessEscrow>) -> Result<()> {
    let a = ctx.accounts;
    require!(a.show.lifecycle == Lifecycle::OnSale, EscrowError::State);
    let enough = a.show.sold >= policy::minimum_sales(a.show.capacity);
    require!(
        enough || Clock::get()?.unix_timestamp >= a.show.target_cutoff,
        EscrowError::Time
    );
    a.fee.charge()?;
    a.show.lifecycle = if enough {
        Lifecycle::SalesConfirmed
    } else {
        Lifecycle::Cancelled
    };
    Ok(())
}

#[derive(Accounts)]
pub struct CancelEscrow<'info> {
    pub band: Signer<'info>,
    pub venue: Signer<'info>,
    #[account(mut, has_one = band, has_one = venue)]
    pub show: Account<'info, EscrowShow>,
    pub fee: ActionFee<'info>,
}

pub fn cancel(ctx: Context<CancelEscrow>) -> Result<()> {
    let a = ctx.accounts;
    require!(
        matches!(
            a.show.lifecycle,
            Lifecycle::OnSale | Lifecycle::SalesConfirmed
        ),
        EscrowError::State
    );
    require!(
        Clock::get()?.unix_timestamp < a.show.show_end,
        EscrowError::Time
    );
    a.fee.charge()?;
    a.show.lifecycle = Lifecycle::Cancelled;
    Ok(())
}

#[derive(Accounts)]
pub struct ConfirmEscrow<'info> {
    pub organizer: Signer<'info>,
    #[account(mut)]
    pub show: Account<'info, EscrowShow>,
    pub fee: ActionFee<'info>,
}

pub fn confirm(ctx: Context<ConfirmEscrow>) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    require!(
        a.show.lifecycle == Lifecycle::SalesConfirmed,
        EscrowError::State
    );
    require!(
        (a.show.show_end..a.show.finalize_at).contains(&now),
        EscrowError::Time
    );
    let organizer = a.organizer.key();
    let confirmed = if organizer == a.show.band {
        &mut a.show.band_confirmed
    } else if organizer == a.show.venue {
        &mut a.show.venue_confirmed
    } else {
        return err!(EscrowError::Unauthorized);
    };
    require!(!*confirmed, EscrowError::State);
    a.fee.charge()?;
    *confirmed = true;
    Ok(())
}

pub fn finalize(ctx: Context<ProcessEscrow>) -> Result<()> {
    let a = ctx.accounts;
    require!(
        a.show.lifecycle == Lifecycle::SalesConfirmed,
        EscrowError::State
    );
    require!(
        Clock::get()?.unix_timestamp >= a.show.finalize_at,
        EscrowError::Time
    );
    a.fee.charge()?;
    let show = &mut a.show;
    show.lifecycle = if policy::played(
        show.sold,
        show.scanned,
        show.band_confirmed,
        show.venue_confirmed,
    ) {
        Lifecycle::Played
    } else {
        Lifecycle::Cancelled
    };
    Ok(())
}

#[derive(Accounts)]
pub struct FundScanBudget<'info> {
    pub venue: Signer<'info>,
    #[account(mut, address = fee.config.processor)]
    pub processor: Signer<'info>,
    #[account(mut, has_one = venue)]
    pub show: Account<'info, EscrowShow>,
    pub fee: ActionFee<'info>,
    #[account(mut, dup, token::mint = fee.mint, token::authority = venue)]
    pub venue_tokens: Account<'info, TokenAccount>,
    #[account(address = fee.mint.key())]
    pub mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    #[account(init, payer = processor, seeds = [b"scan_budget", show.key().as_ref()], bump, token::mint = mint, token::authority = show)]
    pub scan_vault: Account<'info, TokenAccount>,
    pub system_program: Program<'info, System>,
}

pub fn fund_scan(ctx: Context<FundScanBudget>) -> Result<()> {
    let a = ctx.accounts;
    require!(
        a.show.lifecycle == Lifecycle::SalesConfirmed && !a.show.scan_budget_funded,
        EscrowError::State
    );
    require!(
        Clock::get()?.unix_timestamp < a.show.show_start,
        EscrowError::Time
    );
    let amount = u64::from(a.show.capacity) * policy::ACTION_FEE;
    a.fee.charge()?;
    transfer(
        a.fee.token_program.to_account_info(),
        a.fee.mint.to_account_info(),
        a.venue_tokens.to_account_info(),
        a.scan_vault.to_account_info(),
        a.venue.to_account_info(),
        amount,
        &[],
    )?;
    a.show.scan_budget_funded = true;
    a.show.scan_remaining = amount;
    a.show.scan_rent_payer = a.processor.key();
    Ok(())
}

#[derive(Accounts)]
pub struct CheckIn<'info> {
    pub door_staff: Signer<'info>,
    #[account(mut, address = config.processor)]
    pub processor: Signer<'info>,
    #[account(mut, has_one = door_staff)]
    pub show: Account<'info, EscrowShow>,
    #[account(mut, has_one = show, seeds = [b"ticket", show.key().as_ref(), purchase.buyer.as_ref()], bump)]
    pub purchase: Box<Account<'info, Purchase>>,
    #[account(seeds = [b"config"], bump, has_one = mint)]
    pub config: Account<'info, EscrowConfig>,
    pub mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"scan_budget", show.key().as_ref()], bump, token::mint = mint, token::authority = show)]
    pub scan_vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = mint, token::authority = config.greenroom, address = anchor_spl::associated_token::get_associated_token_address(&config.greenroom, &mint.key()))]
    pub greenroom_tokens: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn scan(ctx: Context<CheckIn>, purchase_index: u8, ticket_index: u16) -> Result<()> {
    let a = ctx.accounts;
    let now = Clock::get()?.unix_timestamp;
    let show = &mut a.show;
    require!(
        show.lifecycle == Lifecycle::SalesConfirmed,
        EscrowError::State
    );
    require!(
        (show.show_start..show.finalize_at).contains(&now),
        EscrowError::Time
    );
    let entry = a
        .purchase
        .entries
        .get_mut(usize::from(purchase_index))
        .ok_or(EscrowError::TicketIndex)?;
    require!(ticket_index < entry.quantity, EscrowError::TicketIndex);
    let bit = 1u16
        .checked_shl(u32::from(ticket_index))
        .ok_or(EscrowError::TicketIndex)?;
    require!(entry.scan_mask & bit == 0, EscrowError::DuplicateScan);
    require!(
        show.scan_budget_funded && show.scan_remaining >= policy::ACTION_FEE,
        EscrowError::ScanBudget
    );
    let date = show.show_date.to_le_bytes();
    let bump = [show.bump];
    let seeds = show.seeds(&date, &bump);
    transfer(
        a.token_program.to_account_info(),
        a.mint.to_account_info(),
        a.scan_vault.to_account_info(),
        a.greenroom_tokens.to_account_info(),
        show.to_account_info(),
        policy::ACTION_FEE,
        &[&seeds],
    )?;
    entry.scan_mask |= bit;
    show.scanned = show.scanned.checked_add(1).ok_or(EscrowError::Math)?;
    show.scan_remaining -= policy::ACTION_FEE;
    Ok(())
}

#[derive(Accounts)]
pub struct RefundEscrow<'info> {
    pub processor: Signer<'info>,
    #[account(mut)]
    pub show: Account<'info, EscrowShow>,
    #[account(mut, has_one = show, seeds = [b"ticket", show.key().as_ref(), purchase.buyer.as_ref()], bump)]
    pub purchase: Box<Account<'info, Purchase>>,
    #[account(seeds = [b"config"], bump, has_one = mint)]
    pub config: Account<'info, EscrowConfig>,
    pub mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"vault", show.key().as_ref()], bump, token::mint = mint, token::authority = show)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, token::mint = mint, token::authority = purchase.buyer)]
    pub buyer_tokens: Account<'info, TokenAccount>,
    #[account(mut, dup, token::mint = mint, token::authority = processor)]
    pub processor_tokens: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn refund_purchase(ctx: Context<RefundEscrow>, purchase_index: u8) -> Result<()> {
    let a = ctx.accounts;
    let show = &mut a.show;
    require!(show.lifecycle == Lifecycle::Cancelled, EscrowError::State);
    let entry = a
        .purchase
        .entries
        .get_mut(usize::from(purchase_index))
        .ok_or(EscrowError::TicketIndex)?;
    require!(!entry.refunded, EscrowError::DuplicateRefund);
    let (net, fee) = policy::refund(entry.principal).ok_or(EscrowError::Math)?;
    let date = show.show_date.to_le_bytes();
    let bump = [show.bump];
    let seeds = show.seeds(&date, &bump);
    for (destination, amount) in [
        (a.buyer_tokens.to_account_info(), net),
        (a.processor_tokens.to_account_info(), fee),
    ] {
        transfer(
            a.token_program.to_account_info(),
            a.mint.to_account_info(),
            a.vault.to_account_info(),
            destination,
            show.to_account_info(),
            amount,
            &[&seeds],
        )?;
    }
    entry.refunded = true;
    show.disburse(entry.principal)
}

#[derive(Accounts)]
pub struct SettleEscrow<'info> {
    #[account(mut)]
    pub show: Account<'info, EscrowShow>,
    pub fee: ActionFee<'info>,
    #[account(mut, seeds = [b"vault", show.key().as_ref()], bump, token::mint = fee.mint, token::authority = show)]
    pub vault: Account<'info, TokenAccount>,
    #[account(mut, dup, token::mint = fee.mint, token::authority = show.band)]
    pub band_tokens: Account<'info, TokenAccount>,
    #[account(mut, dup, token::mint = fee.mint, token::authority = show.venue)]
    pub venue_tokens: Account<'info, TokenAccount>,
}

pub fn settle(ctx: Context<SettleEscrow>) -> Result<()> {
    let a = ctx.accounts;
    let show = &mut a.show;
    require!(show.lifecycle == Lifecycle::Played, EscrowError::State);
    let gross = show.outstanding;
    let (band, venue, greenroom) = policy::split(gross, show.venue_bps).ok_or(EscrowError::Math)?;
    let date = show.show_date.to_le_bytes();
    let bump = [show.bump];
    let seeds = show.seeds(&date, &bump);
    a.fee.charge()?;
    for (destination, amount) in [
        (a.band_tokens.to_account_info(), band),
        (a.venue_tokens.to_account_info(), venue),
        (a.fee.fee_destination.to_account_info(), greenroom),
    ] {
        transfer(
            a.fee.token_program.to_account_info(),
            a.fee.mint.to_account_info(),
            a.vault.to_account_info(),
            destination,
            show.to_account_info(),
            amount,
            &[&seeds],
        )?;
    }
    show.disburse(gross)?;
    show.lifecycle = Lifecycle::Settled;
    Ok(())
}

#[derive(Accounts)]
pub struct CloseEscrowVault<'info> {
    #[account(mut, has_one = band)]
    pub show: Box<Account<'info, EscrowShow>>,
    /// CHECK: Recorded band rent recipient.
    #[account(mut)]
    pub band: UncheckedAccount<'info>,
    pub fee: ActionFee<'info>,
    #[account(mut, seeds = [b"vault", show.key().as_ref()], bump, token::mint = fee.mint, token::authority = show)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, dup, token::mint = fee.mint, token::authority = band)]
    pub band_tokens: Box<Account<'info, TokenAccount>>,
    #[account(mut, seeds = [b"scan_budget", show.key().as_ref()], bump, token::mint = fee.mint, token::authority = show)]
    pub scan_vault: Option<Box<Account<'info, TokenAccount>>>,
    #[account(mut, dup, token::mint = fee.mint, token::authority = show.venue)]
    pub venue_tokens: Option<Box<Account<'info, TokenAccount>>>,
    /// CHECK: Recorded sponsor rent recipient.
    #[account(mut, address = show.scan_rent_payer)]
    pub scan_rent_payer: Option<UncheckedAccount<'info>>,
}

pub fn reclaim(ctx: Context<CloseEscrowVault>) -> Result<()> {
    let a = ctx.accounts;
    let show = &mut a.show;
    require!(
        matches!(show.lifecycle, Lifecycle::Cancelled | Lifecycle::Settled) && !show.vault_closed,
        EscrowError::State
    );
    require!(show.outstanding == 0, EscrowError::Outstanding);
    let date = show.show_date.to_le_bytes();
    let bump = [show.bump];
    let seeds = show.seeds(&date, &bump);
    a.fee.charge()?;
    if show.scan_budget_funded {
        let scan = a.scan_vault.as_ref().ok_or(EscrowError::Account)?;
        let venue = a.venue_tokens.as_ref().ok_or(EscrowError::Account)?;
        let sponsor = a.scan_rent_payer.as_ref().ok_or(EscrowError::Account)?;
        transfer(
            a.fee.token_program.to_account_info(),
            a.fee.mint.to_account_info(),
            scan.to_account_info(),
            venue.to_account_info(),
            show.to_account_info(),
            scan.amount,
            &[&seeds],
        )?;
        close_token(
            a.fee.token_program.to_account_info(),
            scan.to_account_info(),
            sponsor.to_account_info(),
            show.to_account_info(),
            &[&seeds],
        )?;
    }
    transfer(
        a.fee.token_program.to_account_info(),
        a.fee.mint.to_account_info(),
        a.vault.to_account_info(),
        a.band_tokens.to_account_info(),
        show.to_account_info(),
        a.vault.amount,
        &[&seeds],
    )?;
    close_token(
        a.fee.token_program.to_account_info(),
        a.vault.to_account_info(),
        a.band.to_account_info(),
        show.to_account_info(),
        &[&seeds],
    )?;
    show.scan_remaining = 0;
    show.vault_closed = true;
    Ok(())
}

#[derive(Accounts)]
pub struct CloseEscrowPurchase<'info> {
    pub show: Account<'info, EscrowShow>,
    #[account(mut, close = storage_payer, has_one = show, has_one = storage_payer, seeds = [b"ticket", show.key().as_ref(), purchase.buyer.as_ref()], bump)]
    pub purchase: Box<Account<'info, Purchase>>,
    /// CHECK: Recorded original payer receives the rent.
    #[account(mut)]
    pub storage_payer: UncheckedAccount<'info>,
    pub fee: ActionFee<'info>,
}

pub fn reclaim_purchase(ctx: Context<CloseEscrowPurchase>) -> Result<()> {
    let a = ctx.accounts;
    require!(
        a.show.lifecycle == Lifecycle::Settled
            || (a.show.lifecycle == Lifecycle::Cancelled
                && a.purchase.entries.iter().all(|entry| entry.refunded)),
        EscrowError::Outstanding
    );
    a.fee.charge()
}
