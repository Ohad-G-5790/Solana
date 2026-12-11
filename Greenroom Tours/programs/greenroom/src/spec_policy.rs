//! Arithmetic shared by the capstone escrow handlers. All amounts are USDC base units.

pub const ACTION_FEE: u64 = 10_000;
pub const PROPOSAL_TTL: i64 = 7 * 86_400;
pub const DECLINE_COOLDOWN: i64 = 14 * 86_400;
pub const MAX_BUYER_TICKETS: u16 = 10;

pub fn minimum_sales(capacity: u32) -> u32 {
    (u64::from(capacity) * 60).div_ceil(100) as u32
}

pub fn proposal_expiry(submitted_at: i64, booking_cutoff: i64) -> Option<i64> {
    Some(submitted_at.checked_add(PROPOSAL_TTL)?.min(booking_cutoff))
}

pub fn played(sold: u32, scanned: u32, band: bool, venue: bool) -> bool {
    if sold == 0 || scanned > sold {
        return false;
    }
    let sold = u64::from(sold);
    let attendance = u64::from(scanned) * 100;
    if attendance > sold * 70 {
        band || venue
    } else {
        attendance > sold * 5 && band && venue
    }
}

pub fn refund(principal: u64) -> Option<(u64, u64)> {
    let buyer_amount = principal.checked_sub(ACTION_FEE)?;
    (buyer_amount > 0).then_some((buyer_amount, ACTION_FEE))
}

pub fn split(gross: u64, venue_bps: u16) -> Option<(u64, u64, u64)> {
    if !(1..9000).contains(&venue_bps) {
        return None;
    }
    let venue = (u128::from(gross) * u128::from(venue_bps) / 10_000) as u64;
    let greenroom = gross / 10;
    Some((gross - venue - greenroom, venue, greenroom))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sales_threshold_and_expiry_boundaries() {
        assert_eq!(minimum_sales(100), 60);
        assert_eq!(minimum_sales(101), 61);
        assert_eq!(minimum_sales(1), 1);
        assert_eq!(proposal_expiry(0, PROPOSAL_TTL + 1), Some(PROPOSAL_TTL));
        assert_eq!(proposal_expiry(0, PROPOSAL_TTL - 1), Some(PROPOSAL_TTL - 1));
    }

    #[test]
    fn attendance_requires_the_right_confirmations() {
        assert!(!played(100, 5, true, true));
        assert!(played(100, 6, true, true));
        assert!(!played(100, 70, true, false));
        assert!(played(100, 70, true, true));
        assert!(!played(100, 71, false, false));
        assert!(played(100, 71, false, true));
        assert!(played(100, 71, true, false));
        assert!(played(101, 71, false, true));
        assert!(!played(0, 0, true, true));
        assert!(!played(2, 3, true, true));
    }

    #[test]
    fn refunds_and_settlement_conserve_principal() {
        assert_eq!(refund(25_000_000), Some((24_990_000, 10_000)));
        assert_eq!(refund(ACTION_FEE), None);
        assert_eq!(
            split(100_000_000, 3000),
            Some((60_000_000, 30_000_000, 10_000_000))
        );
        assert_eq!(
            split(100_000_009, 3333),
            Some((56_670_007, 33_330_002, 10_000_000))
        );
        let (band, venue, greenroom) = split(u64::MAX, 8999).unwrap();
        assert_eq!(band + venue + greenroom, u64::MAX);
    }
}

pub const DAY: i64 = 86_400;
pub const DEFAULT_SALES_MINUTE: u16 = 15 * 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cutoffs {
    pub booking: i64,
    pub target: i64,
    pub online_close: i64,
    pub show_start: i64,
    pub show_end: i64,
    pub finalize: i64,
}

/// Offsets, in seconds east of UTC, are supplied for each signed local boundary.
pub fn cutoffs(date: u32, online_minute: Option<u16>, offsets: [i32; 6]) -> Option<Cutoffs> {
    let year = i64::from(date / 10_000);
    let month = i64::from(date / 100 % 100);
    let day = i64::from(date % 100);
    let minute = online_minute.unwrap_or(DEFAULT_SALES_MINUTE);
    if !(1..=9999).contains(&year)
        || !(1..=12).contains(&month)
        || !(1..=days_in_month(year, month)).contains(&day)
        || minute >= 1440
        || offsets
            .iter()
            .any(|offset| !(-86_399..=86_399).contains(offset))
    {
        return None;
    }
    let booking_month_index = year * 12 + month - 1 - 3;
    let booking_year = booking_month_index.div_euclid(12);
    let booking_month = booking_month_index.rem_euclid(12) + 1;
    let booking_day = day.min(days_in_month(booking_year, booking_month));
    let show_day = civil_day(year, month, day);
    let utc = |local_day: i64, wall_seconds: i64, offset: i32| {
        local_day * DAY + wall_seconds - i64::from(offset)
    };
    let times = Cutoffs {
        booking: utc(
            civil_day(booking_year, booking_month, booking_day),
            0,
            offsets[0],
        ),
        target: utc(show_day - 60, 0, offsets[1]),
        online_close: utc(show_day, i64::from(minute) * 60, offsets[2]),
        show_start: utc(show_day, 0, offsets[3]),
        show_end: utc(show_day + 1, 0, offsets[4]),
        finalize: utc(show_day + 3, 0, offsets[5]),
    };
    (times.booking < times.target
        && times.target < times.show_start
        && times.show_start <= times.online_close
        && times.online_close < times.show_end
        && times.show_end < times.finalize)
        .then_some(times)
}

fn days_in_month(year: i64, month: i64) -> i64 {
    match month {
        2 if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Convert a Gregorian date to days since the Unix epoch, using March as month zero.
fn civil_day(year: i64, month: i64, day: i64) -> i64 {
    let year = year - i64::from(month <= 2);
    let era = year.div_euclid(400);
    let year_in_era = year.rem_euclid(400);
    let month_from_march = (month + 9) % 12;
    let day_in_year = (153 * month_from_march + 2) / 5 + day - 1;
    era * 146_097 + year_in_era * 365 + year_in_era / 4 - year_in_era / 100 + day_in_year - 719_468
}

#[cfg(test)]
mod calendar_tests {
    use super::*;

    #[test]
    fn berlin_dates_use_local_midnight_and_a_default_sales_time() {
        let t = cutoffs(20270103, None, [7200, 3600, 3600, 3600, 3600, 3600]).unwrap();
        assert_eq!(t.booking, 1_790_978_400);
        assert_eq!(t.target, 1_793_746_800);
        assert_eq!(t.online_close, t.show_start + 15 * 3600);
        assert_eq!(t.finalize, 1_799_190_000);
    }

    #[test]
    fn calendar_days_can_span_a_clock_change() {
        let t = cutoffs(20270327, Some(1020), [3600, 3600, 3600, 3600, 3600, 7200]).unwrap();
        assert_eq!(t.finalize - t.show_end, 47 * 3600);
        assert_eq!(t.online_close - t.show_start, 17 * 3600);
    }

    #[test]
    fn booking_month_clamps_to_last_valid_day() {
        let t = cutoffs(20270531, None, [0; 6]).unwrap();
        assert_eq!(t.booking, 1_803_772_800);
        assert!(cutoffs(20270229, None, [0; 6]).is_none());
        assert!(cutoffs(20270103, Some(1440), [0; 6]).is_none());
    }
}
