//! The maths behind PFWA markets, with no Solana types so `cargo test` checks it on any machine.
//!
//! **Curves.** Each option has its own price line, set by two numbers fixed when the market opens: the first
//! share's price `p0` (lamports per whole share) and `s0`, the supply (raw units) at which the price has doubled.
//! The price rises by `p0` over each piece, and the pieces get longer as supply grows:
//!
//! | Curve        | Piece n covers supply (× s0) | Price at the end of piece n |
//! |--------------|------------------------------|-----------------------------|
//! | Steep        | one piece, forever           | p0 · (1 + x / s0)           |
//! | Balanced     | n² to (n + 1)²               | p0 · (2 + n), like √x       |
//! | Gentle       | 2ⁿ − 1 to 2ⁿ⁺¹ − 1           | p0 · (2 + n), like log₂ x   |
//!
//! The first piece is the same on all three, so the price doubles at the same point on every curve, once a side
//! holds 1.5 · p0 · s0 / 10⁶ lamports.
//!
//! **Reserve.** `reserve_at(x)` is the exact area under the line from 0 to x, rounded down once. A buy costs
//! `reserve_at(after) − reserve_at(before)` and a sell pays the same difference back, so an option's reserve always
//! equals `reserve_at(supply)` whatever order trades come in, and every sell is covered.
//!
//! **Promises.** A buy locks in a minimum payout if its option wins, so a late buyer who is right is never paid
//! less than promised. The pot (every reserve plus the winners' pot) always covers each option's promises. A sale
//! pays a sell tax of at least the market's minimum, and more only when paying it out would leave the pot short of
//! someone's promise.

pub const SHARE_SCALE: u128 = 1_000_000;
pub const BPS: u128 = 10_000;

pub const STEEP: u8 = 0;
pub const BALANCED: u8 = 1;
pub const GENTLE: u8 = 2;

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

/// Area under price/p0 from 0 to `x`, as an exact fraction (numerator, denominator), in raw share units.
fn area(kind: u8, s0: u128, x: u128) -> Option<(u128, u128)> {
    if s0 == 0 {
        return None;
    }
    match kind {
        STEEP => {
            // x + x² / (2·s0)
            let num = s0.checked_mul(2)?.checked_mul(x)?.checked_add(x.checked_mul(x)?)?;
            Some((num, s0.checked_mul(2)?))
        }
        BALANCED => {
            // Full pieces 0..n: s0 · Σ (2k+1)(k + 1.5) = s0 · S6 / 6; then the part of piece n up to x.
            let n = isqrt(x / s0);
            let s6 = if n == 0 {
                0
            } else {
                let a = 2u128.checked_mul(n - 1)?.checked_mul(n)?.checked_mul(2 * n - 1)?;
                let b = 12u128.checked_mul(n)?.checked_mul(n - 1)?;
                a.checked_add(b)?.checked_add(9u128.checked_mul(n)?)?
            };
            let k = n.checked_mul(2)?.checked_add(1)?; // piece n is k·s0 long
            let w = x.checked_sub(n.checked_mul(n)?.checked_mul(s0)?)?;
            let den = 6u128.checked_mul(k)?.checked_mul(s0)?;
            let full = s6.checked_mul(s0)?.checked_mul(s0)?.checked_mul(k)?;
            let part = den.checked_mul(n + 1)?.checked_mul(w)?.checked_add(3u128.checked_mul(w)?.checked_mul(w)?)?;
            Some((full.checked_add(part)?, den))
        }
        GENTLE => {
            // Piece k covers s0·(2ᵏ − 1) .. s0·(2ᵏ⁺¹ − 1). Full pieces 0..k: s0 · ((2k − 1)·2ᵏ + 1) / 2.
            let q = s0.checked_add(x)? / s0;
            let k = 127 - q.leading_zeros(); // floor(log₂ q), q ≥ 1
            let pow = 1u128.checked_shl(k)?;
            let seg = s0.checked_mul(pow)?; // piece k's length
            let f2 = if k == 0 { 0 } else { (2 * k as u128 - 1).checked_mul(pow)?.checked_add(1)? };
            let w = x.checked_sub(s0.checked_mul(pow - 1)?)?;
            let den = seg.checked_mul(2)?;
            let full = f2.checked_mul(s0)?.checked_mul(seg)?;
            let part = den.checked_mul(k as u128 + 1)?.checked_mul(w)?.checked_add(w.checked_mul(w)?)?;
            Some((full.checked_add(part)?, den))
        }
        _ => None,
    }
}

pub fn valid_curve(kind: u8) -> bool {
    kind <= GENTLE
}

/// Lamports an option's curve holds at `supply` raw shares. Never decreases as supply grows.
pub fn reserve_at(kind: u8, p0: u64, s0: u64, supply: u64) -> Option<u64> {
    let (num, den) = area(kind, s0 as u128, supply as u128)?;
    let v = (p0 as u128).checked_mul(num)? / den.checked_mul(SHARE_SCALE)?;
    u64::try_from(v).ok()
}

/// Lamports to buy `t` raw shares at `supply`, before fees.
pub fn cost_to_buy(kind: u8, p0: u64, s0: u64, supply: u64, t: u64) -> Option<u64> {
    reserve_at(kind, p0, s0, supply.checked_add(t)?)?.checked_sub(reserve_at(kind, p0, s0, supply)?)
}

/// Lamports `t` raw shares are worth on the curve at `supply`, before the sell tax.
pub fn proceeds_from_sell(kind: u8, p0: u64, s0: u64, supply: u64, t: u64) -> Option<u64> {
    reserve_at(kind, p0, s0, supply)?.checked_sub(reserve_at(kind, p0, s0, supply.checked_sub(t)?)?)
}

/// Lamports per whole share for the next share at `supply` (for charts).
pub fn spot_price(kind: u8, p0: u64, s0: u64, supply: u64) -> u64 {
    let (p, s, x) = (p0 as u128, s0.max(1) as u128, supply as u128);
    let v = match kind {
        STEEP => p.saturating_add(p.saturating_mul(x) / s),
        BALANCED => {
            let n = isqrt(x / s);
            let w = x - n * n * s;
            p.saturating_mul(1 + n).saturating_add(p.saturating_mul(w) / ((2 * n + 1) * s))
        }
        _ => {
            let k = 127 - ((s + x) / s).leading_zeros();
            let seg = s << k;
            let w = x - s * ((1u128 << k) - 1);
            p.saturating_mul(1 + k as u128).saturating_add(p.saturating_mul(w) / seg)
        }
    };
    u64::try_from(v).unwrap_or(u64::MAX)
}

/// `amount × bps / 10,000`, rounded down.
pub fn fee(amount: u64, bps: u16) -> u64 {
    ((amount as u128 * bps as u128) / BPS) as u64
}

/// What a buy of `t` shares costs in total: the curve cost, the protocol fee and the creator fee.
pub fn cost_with_fees(kind: u8, p0: u64, s0: u64, supply: u64, t: u64, protocol_bps: u16, creator_bps: u16) -> Option<u64> {
    let raw = cost_to_buy(kind, p0, s0, supply, t)?;
    raw.checked_add(fee(raw, protocol_bps))?.checked_add(fee(raw, creator_bps))
}

/// The most raw shares `lamports` buys at `supply`, fees included.
///
/// Onchain compute is tight, so this first finds the largest curve cost the budget covers after fees, then gets
/// close to the answer with a few Newton steps along the curve, and finishes with a short binary search in a range
/// it has checked. If that range doesn't hold the answer, it falls back to a binary search over everything.
pub fn shares_for_lamports(kind: u8, p0: u64, s0: u64, supply: u64, lamports: u64, protocol_bps: u16, creator_bps: u16) -> Option<u64> {
    if p0 == 0 || s0 == 0 {
        return None;
    }
    // The largest curve cost whose fees still fit. Fees only grow with the cost, and are rounded down, so the
    // estimate below always fits and at most a couple more lamports do.
    let total = |raw: u64| -> Option<u64> { raw.checked_add(fee(raw, protocol_bps))?.checked_add(fee(raw, creator_bps)) };
    let mut budget = (lamports as u128 * BPS / (BPS + protocol_bps as u128 + creator_bps as u128)) as u64;
    while budget < lamports && total(budget + 1).map_or(false, |t| t <= lamports) {
        budget += 1;
    }
    let base = reserve_at(kind, p0, s0, supply)?;
    let target = base.checked_add(budget)?;
    let fits = |x: u64| reserve_at(kind, p0, s0, x).map_or(false, |r| r <= target);

    // The price is never below p0, so this many more raw shares always cost more than the budget.
    let max_x = ((budget as u128 + 2) * SHARE_SCALE / p0 as u128 + 1).min((u64::MAX - supply) as u128) as u64 + supply;

    // Start above the answer (the price from here on is at least today's) and step down along the tangent. The
    // curve bends upward, so the steps never pass the answer.
    let sp = spot_price(kind, p0, s0, supply).max(1) as u128;
    let mut x = ((budget as u128 + 2) * SHARE_SCALE / sp + 1).min((max_x - supply) as u128) as u64 + supply;
    for _ in 0..12 {
        let r = match reserve_at(kind, p0, s0, x) {
            Some(r) => r,
            None => break,
        };
        if r <= target {
            break;
        }
        // The price rounded up, so a step never overshoots the answer.
        let step = ((r - target) as u128 * SHARE_SCALE / (spot_price(kind, p0, s0, x) as u128 + 1)) as u64;
        if step == 0 {
            break;
        }
        x = x.saturating_sub(step).max(supply);
    }

    // Raw shares worth about 16 lamports at the lowest price: the room left for rounding.
    let margin = (16 * SHARE_SCALE / p0 as u128 + 1).min(u64::MAX as u128) as u64;
    let mut lo = x.saturating_sub(margin).max(supply);
    let mut hi = x.saturating_add(margin).min(max_x);
    if !fits(lo) {
        lo = supply;
    }
    if fits(hi) && hi < max_x {
        hi = max_x;
    }
    while lo < hi {
        let mid = lo + (hi - lo + 1) / 2;
        if fits(mid) {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    Some(lo - supply)
}

/// The payout a buy locks in if its option wins.
///
/// `pot_after` is every reserve plus the winners' pot after the buy, `promised` what this option's holders were
/// already promised, `supply_after` the option's supply after the buy. The buyer is promised their curve cost back
/// plus `strength_bps` of whatever their share of the pot is worth above that, but never more than the pot has
/// left over this option's existing promises.
pub fn promise_for_buy(pot_after: u64, promised: u64, supply_after: u64, shares: u64, cost: u64, strength_bps: u16) -> Option<u64> {
    if supply_after == 0 {
        return None;
    }
    let share_of_pot = (pot_after as u128).checked_mul(shares as u128)? / supply_after as u128;
    let above = share_of_pot.saturating_sub(cost as u128);
    let want = (cost as u128).checked_add(above.checked_mul(strength_bps as u128)? / BPS)?;
    let room = pot_after.checked_sub(promised)? as u128;
    u64::try_from(want.min(room)).ok()
}

/// Where a sale's curve value goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct SellSplit {
    pub to_seller: u64,
    /// Stays in the market for the winners.
    pub to_pot: u64,
    /// To the protocol (treasury and $PFWA buyback).
    pub to_protocol: u64,
    /// Owed to the market's creator.
    pub to_creator: u64,
}

/// Splits a sale worth `value` on the curve. The tax is at least `tax_bps`, split into the pot, the protocol and the
/// creator by `pot_bps` / `creator_bps` (the protocol gets the rest). `room` is how much may leave the market
/// without leaving any option's promises uncovered; if the seller's share plus the protocol and creator cuts would
/// take more, the seller gets less (then, only if needed, the protocol and creator), and the difference stays in the
/// pot. The four parts always add up to `value`.
pub fn split_sell(value: u64, tax_bps: u16, pot_bps: u16, creator_bps: u16, room: u64) -> SellSplit {
    let tax = fee(value, tax_bps);
    let mut to_creator = fee(tax, creator_bps);
    let mut to_protocol = tax - fee(tax, pot_bps) - to_creator;
    let mut to_seller = value - tax;
    let leaving = to_seller + to_protocol + to_creator;
    if leaving > room {
        let mut short = leaving - room;
        let cut = short.min(to_seller);
        to_seller -= cut;
        short -= cut;
        if short > 0 {
            let both = to_protocol + to_creator;
            let keep = both - short;
            let protocol = ((to_protocol as u128 * keep as u128) / both as u128) as u64;
            to_creator = keep - protocol;
            to_protocol = protocol;
        }
    }
    SellSplit { to_seller, to_pot: value - to_seller - to_protocol - to_creator, to_protocol, to_creator }
}

/// How much of a sale may leave the market: the pot, less the largest promise any option will still have.
pub fn sell_room(pot: u64, promised: &[u64], option: usize, released: u64) -> Option<u64> {
    let mut need = promised.get(option)?.checked_sub(released)?;
    for (i, p) in promised.iter().enumerate() {
        if i != option {
            need = need.max(*p);
        }
    }
    pot.checked_sub(need)
}

/// `part × a / b`, rounded down. For releasing promises and costs pro rata when part of a position is sold.
pub fn pro_rata(value: u64, a: u64, b: u64) -> Option<u64> {
    if b == 0 {
        return None;
    }
    u64::try_from((value as u128).checked_mul(a as u128)? / b as u128).ok()
}

/// A winning position's payout: its promise, plus its share of whatever the pot holds beyond every promise.
pub fn winner_payout(promise: u64, shares: u64, final_pot: u64, final_promised: u64, final_supply: u64) -> Option<u64> {
    let surplus = final_pot.checked_sub(final_promised)?;
    promise.checked_add(pro_rata(surplus, shares, final_supply)?)
}

/// A position's refund when a market is void: the pot, shared by what each position paid in.
pub fn refund(cost: u64, final_pot: u64, final_cost: u64) -> u64 {
    pro_rata(final_pot, cost, final_cost).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ONE: u64 = 1_000_000; // one share
    const SOL: u64 = 1_000_000_000;
    // Price starts at 1,000 lamports a share and doubles once a side holds 0.25 SOL.
    const P0: u64 = 1_000;
    const S0: u64 = 166_666_666_666;

    #[test]
    fn steep_matches_closed_form() {
        // 600 lamports, doubling after 1 share: ∫0..1000 600(1+x) = 600·1000 + 300·1000² = 300,600,000
        assert_eq!(cost_to_buy(STEEP, 600, ONE, 0, 1000 * ONE), Some(300_600_000));
        assert_eq!(cost_to_buy(STEEP, 600, ONE, 1000 * ONE, 1000 * ONE), Some(900_600_000));
    }

    #[test]
    fn every_curve_doubles_at_the_same_reserve() {
        for kind in [STEEP, BALANCED, GENTLE] {
            let r = reserve_at(kind, P0, S0, S0).unwrap();
            assert!(r >= SOL / 4 - 2 && r <= SOL / 4, "{kind}: {r}");
            assert_eq!(spot_price(kind, P0, S0, S0), 2 * P0);
        }
    }

    fn supply_for(kind: u8, lamports: u64) -> u64 {
        let (mut lo, mut hi) = (0u64, 1u64 << 52);
        while lo < hi {
            let mid = lo + (hi - lo + 1) / 2;
            if reserve_at(kind, P0, S0, mid).unwrap() <= lamports { lo = mid } else { hi = mid - 1 }
        }
        lo
    }

    #[test]
    fn price_multiples_at_2_and_20_sol() {
        let x = |kind, sol| spot_price(kind, P0, S0, supply_for(kind, sol * SOL)) as f64 / P0 as f64;
        assert!((x(STEEP, 2) - 5.0).abs() < 0.01);
        assert!((x(BALANCED, 2) - 3.19).abs() < 0.01);
        assert!((x(GENTLE, 2) - 3.43).abs() < 0.01);
        assert!((x(STEEP, 20) - 15.52).abs() < 0.01);
        assert!((x(BALANCED, 20) - 6.19).abs() < 0.01);
        assert!((x(GENTLE, 20) - 5.74).abs() < 0.01);
    }

    #[test]
    fn reserve_never_decreases_and_has_no_jumps() {
        for kind in [STEEP, BALANCED, GENTLE] {
            let mut points = vec![];
            for i in 0u64..40 {
                let sq = i * i * S0;
                let lg = S0.checked_mul((1u64 << i) - 1).unwrap_or(u64::MAX);
                for b in [sq, lg] {
                    if b < 10_000_000_000_000_000 {
                        points.extend([b.saturating_sub(1), b, b + 1]);
                    }
                }
            }
            let mut seed = 7u64;
            for _ in 0..2000 {
                seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                points.push(seed % 1_000_000_000_000_000);
            }
            points.retain(|p| *p < 10_000_000_000_000_000);
            points.sort();
            let mut prev = 0;
            for x in points {
                let r = reserve_at(kind, P0, S0, x).unwrap();
                assert!(r >= prev, "curve {kind} goes down at {x}");
                // One more raw share never costs more than the price at the end of its piece.
                let next = reserve_at(kind, P0, S0, x + 1).unwrap();
                assert!(next - r <= spot_price(kind, P0, S0, x + 1) / ONE + 1, "curve {kind} jumps at {x}");
                prev = r;
            }
        }
    }

    #[test]
    fn buying_in_pieces_costs_the_same_as_at_once() {
        for kind in [STEEP, BALANCED, GENTLE] {
            let whole = cost_to_buy(kind, P0, S0, 0, 777_777_777_777).unwrap();
            let mut sum = 0;
            let mut supply = 0;
            for chunk in [1u64, 333, 7_777_777, 1_234_567_890, 776_535_431_776] {
                sum += cost_to_buy(kind, P0, S0, supply, chunk).unwrap();
                supply += chunk;
            }
            assert_eq!(supply, 777_777_777_777);
            assert_eq!(sum, whole);
        }
    }

    #[test]
    fn shares_for_lamports_is_the_largest_that_fits() {
        for kind in [STEEP, BALANCED, GENTLE] {
            for &(supply, lamports) in &[(0u64, SOL), (12_345 * ONE, SOL / 4), (0, 1_100), (0, 1), (S0 * 9, 50 * SOL)] {
                let s = shares_for_lamports(kind, P0, S0, supply, lamports, 50, 50).unwrap();
                assert!(cost_with_fees(kind, P0, S0, supply, s, 50, 50).unwrap() <= lamports);
                assert!(cost_with_fees(kind, P0, S0, supply, s + 1, 50, 50).unwrap() > lamports);
            }
        }
    }

    #[test]
    fn overflow_is_an_error_not_a_panic() {
        for kind in [STEEP, BALANCED, GENTLE] {
            assert!(reserve_at(kind, u64::MAX, 1, u64::MAX).is_none());
        }
        assert!(reserve_at(9, P0, S0, ONE).is_none());
        assert!(reserve_at(STEEP, P0, 0, ONE).is_none());
    }

    #[test]
    fn sell_tax_minimum_and_split() {
        // 1 SOL sale, 10% tax: 70% pot, 20% protocol, 10% creator.
        let s = split_sell(SOL, 1000, 7000, 1000, u64::MAX);
        assert_eq!(s, SellSplit { to_seller: 900_000_000, to_pot: 70_000_000, to_protocol: 20_000_000, to_creator: 10_000_000 });
        // Only 0.5 SOL may leave: the seller takes the cut, the protocol and creator keep theirs.
        let s = split_sell(SOL, 1000, 7000, 1000, 500_000_000);
        assert_eq!(s.to_seller, 470_000_000);
        assert_eq!(s.to_seller + s.to_protocol + s.to_creator, 500_000_000);
        // Nothing may leave.
        let s = split_sell(SOL, 1000, 7000, 1000, 0);
        assert_eq!(s, SellSplit { to_seller: 0, to_pot: SOL, to_protocol: 0, to_creator: 0 });
    }

    /// A small market model on these functions, the same rules lib.rs applies.
    #[derive(Clone)]
    struct Model {
        kind: u8,
        strength: u16,
        supply: Vec<u64>,
        reserve: Vec<u64>,
        promised: Vec<u64>,
        bonus: u64,
        total_cost: u64,
        positions: Vec<(usize, usize, u64, u64, u64)>, // user, option, shares, promise, cost
    }

    impl Model {
        fn new(kind: u8, n: usize, strength: u16) -> Self {
            Model { kind, strength, supply: vec![0; n], reserve: vec![0; n], promised: vec![0; n], bonus: 0, total_cost: 0, positions: vec![] }
        }
        fn pot(&self) -> u64 {
            self.reserve.iter().sum::<u64>() + self.bonus
        }
        fn check(&self) {
            for i in 0..self.supply.len() {
                assert!(self.promised[i] <= self.pot(), "promise {i} not covered");
                assert_eq!(self.reserve[i], reserve_at(self.kind, P0, S0, self.supply[i]).unwrap());
            }
        }
        fn pos(&mut self, u: usize, o: usize) -> usize {
            match self.positions.iter().position(|p| p.0 == u && p.1 == o) {
                Some(i) => i,
                None => {
                    self.positions.push((u, o, 0, 0, 0));
                    self.positions.len() - 1
                }
            }
        }
        fn buy(&mut self, u: usize, o: usize, t: u64) -> u64 {
            let raw = cost_to_buy(self.kind, P0, S0, self.supply[o], t).unwrap();
            self.supply[o] += t;
            self.reserve[o] += raw;
            let promise = promise_for_buy(self.pot(), self.promised[o], self.supply[o], t, raw, self.strength).unwrap();
            let i = self.pos(u, o);
            self.positions[i].2 += t;
            self.positions[i].3 += promise;
            self.positions[i].4 += raw;
            self.promised[o] += promise;
            self.total_cost += raw;
            self.check();
            promise
        }
        fn sell(&mut self, u: usize, o: usize, q: u64) -> Option<SellSplit> {
            let i = self.positions.iter().position(|p| p.0 == u && p.1 == o)?;
            let (_, _, shares, promise, cost) = self.positions[i];
            if q == 0 || q > shares {
                return None;
            }
            let value = proceeds_from_sell(self.kind, P0, S0, self.supply[o], q).unwrap();
            let rel_promise = pro_rata(promise, q, shares).unwrap();
            let rel_cost = pro_rata(cost, q, shares).unwrap();
            let room = sell_room(self.pot(), &self.promised, o, rel_promise).unwrap();
            let s = split_sell(value, 1000, 7000, 1000, room);
            assert_eq!(s.to_seller + s.to_pot + s.to_protocol + s.to_creator, value);
            self.reserve[o] -= value;
            self.supply[o] -= q;
            self.bonus += s.to_pot;
            self.positions[i].2 -= q;
            self.positions[i].3 -= rel_promise;
            self.positions[i].4 -= rel_cost;
            self.promised[o] -= rel_promise;
            self.total_cost -= rel_cost;
            self.check();
            Some(s)
        }
        fn settle_and_pay(&self, winner: Option<usize>) -> (u64, u64) {
            let pot = self.pot();
            let mut paid = 0;
            let void = winner.map_or(true, |w| self.supply[w] == 0);
            for &(_, o, shares, promise, cost) in &self.positions {
                if void {
                    paid += refund(cost, pot, self.total_cost);
                } else if Some(o) == winner {
                    let w = winner.unwrap();
                    let pay = winner_payout(promise, shares, pot, self.promised[w], self.supply[w]).unwrap();
                    assert!(pay >= promise);
                    paid += pay;
                }
            }
            (pot, paid)
        }
    }

    #[test]
    fn alice_and_bob() {
        // Alice buys YES with 1 SOL, then Bob buys NO with 1 SOL, with strong promises.
        let mut m = Model::new(BALANCED, 2, 10_000);
        let t = supply_for(BALANCED, SOL);
        assert_eq!(m.buy(0, 0, t), reserve_at(BALANCED, P0, S0, t).unwrap()); // her money back
        let bob = m.buy(1, 1, t);
        assert_eq!(bob, m.pot()); // the whole pot if NO wins
        // Bob can sell at the 10% minimum: YES only needs Alice's promise covered.
        let mut m2 = m.clone();
        assert_eq!(m2.sell(1, 1, t).unwrap().to_seller, m.reserve[1] - fee(m.reserve[1], 1000));
        // Alice's stake backs Bob's promise, so she can't take it out.
        assert_eq!(m.sell(0, 0, t).unwrap().to_seller, 0);
    }

    #[test]
    fn random_markets_never_promise_more_than_the_pot() {
        let mut seed = 12345u64;
        let mut r = || {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            (seed >> 33) as f64 / (1u64 << 31) as f64
        };
        for _ in 0..1500 {
            let n = 2 + (r() * 4.0) as usize;
            let kind = (r() * 3.0) as u8;
            let strength = [0u16, 5000, 10_000][(r() * 3.0) as usize];
            let mut m = Model::new(kind, n, strength);
            for _ in 0..60 {
                let (u, o) = ((r() * 6.0) as usize, (r() * n as f64) as usize);
                if r() < 0.65 {
                    m.buy(u, o, (r() * r() * 4e12) as u64 + 1);
                } else if let Some(p) = m.positions.iter().find(|p| p.0 == u && p.1 == o) {
                    let q = if r() < 0.5 { p.2 } else { p.2 * ((r() * 100.0) as u64 + 1) / 100 };
                    m.sell(u, o, q);
                }
            }
            let winner = if r() < 0.1 { None } else { Some((r() * n as f64) as usize) };
            let (pot, paid) = m.settle_and_pay(winner);
            assert!(paid <= pot, "paid {paid} > pot {pot}");
        }
    }
}
