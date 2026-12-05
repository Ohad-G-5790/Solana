use anchor_lang::prelude::*;

#[event]
pub struct BandRegistered {
    pub band_profile: Pubkey,
    pub authority: Pubkey,
    pub name: String,
}

#[event]
pub struct BandRenamed {
    pub band_profile: Pubkey,
    pub old_name: String,
    pub name: String,
}

#[event]
pub struct VenueRegistered {
    pub venue_profile: Pubkey,
    pub authority: Pubkey,
    pub name: String,
    pub city: String,
    pub capacity: u32,
}

#[event]
pub struct TourCreated {
    pub tour: Pubkey,
    pub band_profile: Pubkey,
    pub tour_id: u32,
    pub name: String,
    pub starts_at: i64,
    pub ends_at: i64,
}
