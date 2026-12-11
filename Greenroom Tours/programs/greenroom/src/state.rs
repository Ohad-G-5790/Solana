use anchor_lang::prelude::*;

/// A band (or artist). Its counters are the on-chain track record that venue
/// agents read as proof of past concerts; only `settle_show` can increase them.
#[account]
#[derive(InitSpace)]
pub struct BandProfile {
    pub authority: Pubkey,
    #[max_len(32)]
    pub name: String,
    #[max_len(16)]
    pub genre: String,
    pub tours_created: u32,
    pub shows_completed: u32,
    pub tickets_sold_total: u64,
    pub gross_settled_lamports: u64,
    pub bump: u8,
}

/// A venue (club or hall) with its location and standing capacity.
#[account]
#[derive(InitSpace)]
pub struct VenueProfile {
    pub authority: Pubkey,
    #[max_len(32)]
    pub name: String,
    #[max_len(32)]
    pub city: String,
    /// Latitude * 1e6
    pub lat_e6: i32,
    /// Longitude * 1e6
    pub lng_e6: i32,
    pub capacity: u32,
    #[max_len(64)]
    pub time_zone: String,
    pub shows_hosted: u32,
    pub bump: u8,
}

/// A tour groups the shows a band's agent books for one date window and region.
#[account]
#[derive(InitSpace)]
pub struct Tour {
    pub band_profile: Pubkey,
    pub tour_id: u32,
    #[max_len(32)]
    pub name: String,
    #[max_len(16)]
    pub region: String,
    pub starts_at: i64,
    pub ends_at: i64,
    pub shows_count: u16,
    pub bump: u8,
}
