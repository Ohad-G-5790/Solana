use anchor_lang::prelude::*;

use crate::{constants::*, error::EscrowError, events::VenueRegistered, state::VenueProfile};

#[derive(Accounts)]
pub struct RegisterVenue<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + VenueProfile::INIT_SPACE,
        seeds = [VENUE_SEED, authority.key().as_ref()],
        bump
    )]
    pub venue_profile: Account<'info, VenueProfile>,
    pub system_program: Program<'info, System>,
}

pub fn handle_register_venue(
    ctx: Context<RegisterVenue>,
    name: String,
    city: String,
    lat_e6: i32,
    lng_e6: i32,
    capacity: u32,
    time_zone: String,
) -> Result<()> {
    require!(
        !name.is_empty() && name.len() <= MAX_NAME_LEN,
        EscrowError::TextLength
    );
    require!(
        !city.is_empty() && city.len() <= MAX_CITY_LEN,
        EscrowError::TextLength
    );
    require!(capacity > 0, EscrowError::InvalidCapacity);

    require!(
        (-90_000_000..=90_000_000).contains(&lat_e6)
            && (-180_000_000..=180_000_000).contains(&lng_e6),
        EscrowError::InvalidDates
    );
    require!(
        !time_zone.is_empty()
            && time_zone.len() <= 64
            && time_zone
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"/_-+".contains(&c)),
        EscrowError::TextLength
    );

    let venue = &mut ctx.accounts.venue_profile;
    venue.authority = ctx.accounts.authority.key();
    venue.name = name.clone();
    venue.city = city.clone();
    venue.lat_e6 = lat_e6;
    venue.lng_e6 = lng_e6;
    venue.capacity = capacity;
    venue.time_zone = time_zone;
    venue.shows_hosted = 0;
    venue.bump = ctx.bumps.venue_profile;

    emit!(VenueRegistered {
        venue_profile: venue.key(),
        authority: venue.authority,
        name,
        city,
        capacity,
    });
    Ok(())
}
