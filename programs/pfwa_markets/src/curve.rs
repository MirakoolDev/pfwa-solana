//! Linear bonding curve maths, the same curve as BondingCurveToken.sol on Robinhood Chain.
//!
//! Price of the next share: `base + slope * supply`, in lamports per whole share, with `supply` in whole shares.
//! Shares have 6 decimals (`SHARE_SCALE`), so every amount here is in raw units (1 share = 1_000_000).
//! Costs round up and proceeds round down, so a market's reserve always covers every sell.

pub const SHARE_SCALE: u128 = 1_000_000;
/// Scale of a resolved market's redemption price (lamports per raw share unit).
pub const PRICE_SCALE: u128 = 1_000_000_000_000;

fn div_ceil(a: u128, b: u128) -> u128 {
    if a == 0 {
        0
    } else {
        (a - 1) / b + 1
    }
}

/// 1e12 × the area under the curve from `from` to `from + t` (all raw units). Exact, no rounding.
fn area_scaled(base: u64, slope: u64, from: u64, t: u64) -> Option<u128> {
    let (b, s, f, t) = (base as u128, slope as u128, from as u128, t as u128);
    // base * t / 1e6  +  slope * (t * from + t² / 2) / 1e12, multiplied by 1e12 and by 2 to stay in integers
    let base_part = b.checked_mul(t)?.checked_mul(SHARE_SCALE)?.checked_mul(2)?;
    let slope_part = s.checked_mul(t.checked_mul(f)?.checked_mul(2)?.checked_add(t.checked_mul(t)?)?)?;
    base_part.checked_add(slope_part)
}

const AREA_DIV: u128 = SHARE_SCALE * SHARE_SCALE * 2;

/// Lamports to buy `t` raw shares at `supply`, before fees. Rounds up.
pub fn cost_to_buy(base: u64, slope: u64, supply: u64, t: u64) -> Option<u64> {
    let area = area_scaled(base, slope, supply, t)?;
    u64::try_from(div_ceil(area, AREA_DIV)).ok()
}

/// Lamports for selling `t` raw shares back at `supply`, before fees. Rounds down.
pub fn proceeds_from_sell(base: u64, slope: u64, supply: u64, t: u64) -> Option<u64> {
    let from = supply.checked_sub(t)?;
    let area = area_scaled(base, slope, from, t)?;
    u64::try_from(area / AREA_DIV).ok()
}

/// Lamports per whole share for the next share at `supply`.
pub fn spot_price(base: u64, slope: u64, supply: u64) -> u64 {
    let p = base as u128 + (slope as u128 * supply as u128) / SHARE_SCALE;
    u64::try_from(p).unwrap_or(u64::MAX)
}

/// One side's fee (creator or platform) on `amount`, in per mille. Rounds down, like the Solidity version.
pub fn fee(amount: u64, per_mille: u16) -> u64 {
    ((amount as u128 * per_mille as u128) / 1000) as u64
}

/// What a buyer pays in total for `t` shares: the curve cost plus the creator's and the platform's fee.
pub fn cost_with_fees(base: u64, slope: u64, supply: u64, t: u64, fee_per_mille: u16) -> Option<u64> {
    let raw = cost_to_buy(base, slope, supply, t)?;
    raw.checked_add(fee(raw, fee_per_mille).checked_mul(2)?)
}

pub fn isqrt(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    let mut x = 1u128 << ((128 - n.leading_zeros()) / 2 + 1);
    loop {
        let y = (x + n / x) / 2;
        if y >= x {
            return x;
        }
        x = y;
    }
}

/// Estimate of the raw shares `lamports` buys at `supply` before fees (the quadratic's root). May be off by a little;
/// `shares_for_lamports` turns it into an exact answer.
pub fn estimate_shares(base: u64, slope: u64, supply: u64, lamports: u64) -> Option<u64> {
    let (b, s, sup, l) = (base as u128, slope as u128, supply as u128, lamports as u128);
    let est = if s == 0 {
        if b == 0 {
            return None;
        }
        l.checked_mul(SHARE_SCALE)? / b
    } else {
        // (slope/2) t² + (base·1e6 + slope·supply) t − lamports·1e12 = 0
        let bb = b.checked_mul(SHARE_SCALE)?.checked_add(s.checked_mul(sup)?)?;
        let disc = bb.checked_mul(bb)?.checked_add(s.checked_mul(2)?.checked_mul(l)?.checked_mul(SHARE_SCALE * SHARE_SCALE)?)?;
        (isqrt(disc) - bb) / s
    };
    u64::try_from(est).ok()
}

/// The most raw shares that `lamports` buys at `supply`, fees included (`fee_per_mille` each to creator and
/// platform), so that `cost_with_fees(result) <= lamports`. Binary search: cost is monotonic in shares.
pub fn shares_for_lamports(base: u64, slope: u64, supply: u64, lamports: u64, fee_per_mille: u16) -> Option<u64> {
    let mut hi = estimate_shares(base, slope, supply, lamports)?.saturating_add(2);
    let mut lo = 0u64;
    // Make sure hi is out of reach (or the very top of the range).
    while let Some(c) = cost_with_fees(base, slope, supply, hi, fee_per_mille) {
        if c > lamports || hi == u64::MAX {
            break;
        }
        hi = hi.saturating_mul(2);
    }
    while lo < hi {
        let mid = lo + (hi - lo + 1) / 2;
        match cost_with_fees(base, slope, supply, mid, fee_per_mille) {
            Some(c) if c <= lamports => lo = mid,
            _ => hi = mid - 1,
        }
    }
    Some(lo)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Example settings: 600 lamports for the first share, +600 lamports per share sold.
    const BASE: u64 = 600;
    const SLOPE: u64 = 600;
    const ONE: u64 = 1_000_000; // one share

    #[test]
    fn first_share_costs_base_plus_half_slope() {
        // ∫0..1 (600 + 600x) dx = 900
        assert_eq!(cost_to_buy(BASE, SLOPE, 0, ONE), Some(900));
        assert_eq!(spot_price(BASE, SLOPE, 0), 600);
        assert_eq!(spot_price(BASE, SLOPE, ONE), 1200);
    }

    #[test]
    fn matches_closed_form() {
        // 1,000 shares from zero: 600·1000 + 600·1000²/2 = 300,600,000 lamports
        assert_eq!(cost_to_buy(BASE, SLOPE, 0, 1000 * ONE), Some(300_600_000));
        // the next 1,000: 600·1000 + 600·(1000·1000 + 1000²/2) = 900,600,000
        assert_eq!(cost_to_buy(BASE, SLOPE, 1000 * ONE, 1000 * ONE), Some(900_600_000));
    }

    #[test]
    fn buying_in_pieces_never_costs_less_than_at_once() {
        let whole = cost_to_buy(BASE, SLOPE, 0, 777_777_777).unwrap();
        let mut sum = 0u64;
        let mut supply = 0u64;
        for chunk in [1u64, 333, 7_777, 1_234_567, 776_535_099] {
            sum += cost_to_buy(BASE, SLOPE, supply, chunk).unwrap();
            supply += chunk;
        }
        assert_eq!(supply, 777_777_777);
        assert!(sum >= whole);
    }

    #[test]
    fn selling_never_pays_more_than_was_paid() {
        // Buy in odd pieces, sell in other odd pieces: the reserve always covers the sells.
        let mut supply = 0u64;
        let mut reserve = 0u64;
        for chunk in [3u64, 1_000_001, 55_555_555, 9, 123_456_789] {
            reserve += cost_to_buy(BASE, SLOPE, supply, chunk).unwrap();
            supply += chunk;
        }
        for chunk in [7u64, 99_999_999, 80_012_351] {
            let p = proceeds_from_sell(BASE, SLOPE, supply, chunk).unwrap();
            assert!(p <= reserve);
            reserve -= p;
            supply -= chunk;
        }
        assert_eq!(supply, 0);
    }

    #[test]
    fn buy_then_sell_round_trip() {
        let cost = cost_to_buy(BASE, SLOPE, 5 * ONE, 3 * ONE).unwrap();
        let back = proceeds_from_sell(BASE, SLOPE, 8 * ONE, 3 * ONE).unwrap();
        assert_eq!(cost, back); // whole shares at these settings are exact
        assert!(proceeds_from_sell(BASE, SLOPE, ONE, 2 * ONE).is_none());
    }

    #[test]
    fn shares_for_lamports_is_the_largest_that_fits() {
        for &(supply, lamports, f) in &[
            (0u64, 1_000_000_000u64, 15u16), // 1 SOL into a new option, 1.5% each side
            (12_345 * ONE, 250_000_000, 15),
            (0, 900, 0),
            (0, 1, 15),
            (1_000_000 * ONE, 50_000_000_000, 10),
        ] {
            let s = shares_for_lamports(BASE, SLOPE, supply, lamports, f).unwrap();
            assert!(cost_with_fees(BASE, SLOPE, supply, s, f).unwrap() <= lamports);
            assert!(cost_with_fees(BASE, SLOPE, supply, s + 1, f).unwrap() > lamports);
        }
        // Exactly one share for 900 lamports with no fee.
        assert_eq!(shares_for_lamports(BASE, SLOPE, 0, 900, 0), Some(ONE));
    }

    #[test]
    fn flat_curve() {
        assert_eq!(cost_to_buy(1_000, 0, 0, 5 * ONE), Some(5_000));
        assert_eq!(shares_for_lamports(1_000, 0, 77 * ONE, 5_000, 0), Some(5 * ONE));
    }

    #[test]
    fn isqrt_exact() {
        for n in [0u128, 1, 2, 3, 4, 15, 16, 17, 1 << 64, u64::MAX as u128, (1u128 << 100) + 12345] {
            let r = isqrt(n);
            assert!(r * r <= n && (r + 1) * (r + 1) > n, "{n}");
        }
    }

    #[test]
    fn overflow_is_an_error_not_a_panic() {
        assert!(cost_to_buy(u64::MAX, u64::MAX, u64::MAX, u64::MAX).is_none());
    }
}
