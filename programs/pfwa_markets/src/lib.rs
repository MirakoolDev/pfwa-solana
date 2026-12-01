//! PFWA prediction markets on Solana, version 2.
//!
//! A market has 2–10 options. Each option has its own bonding curve (Steep, Balanced or Gentle, see `curve.rs`) and
//! its own reserve; all of a market's SOL sits in the market account. Holdings are positions (one account per
//! wallet, market and option), not tokens, because each buy carries its own promise.
//!
//! - **Promises.** Every buy locks in a minimum payout if its option wins. The pot always covers every option's
//!   promises; the program checks it after every trade.
//! - **Fees.** A buy pays the protocol fee and the market's creator fee (set by the creator, up to the config's
//!   maximum, and only ever lowered). The protocol's cut is split between the treasury and the $PFWA buyback vault.
//! - **Sell tax.** Selling before the deadline pays at least the market's sell tax, always higher than the buy
//!   fees, split between the winners' pot, the protocol and the creator. It is higher only when paying out would
//!   leave a promise uncovered; that extra stays in the pot.
//! - **Resolution.** The resolver (or admin) proposes an outcome, at any time; the creator may propose once the
//!   market has ended. Trading stops. Anyone can dispute within the dispute window by posting a bond, and the admin
//!   then settles it; otherwise anyone can finalize. An outcome can be Invalid, which refunds everyone in proportion
//!   to what they paid in. A market nobody settles in time can be voided by anyone.
//! - **Buyback.** The resolver bot sends the buyback vault's SOL through Relay to buy $PFWA on Robinhood Chain. The
//!   program builds the deposit itself and only lets the SOL go to Relay's configured accounts.
//! - **Limits.** A market's pot can be capped (`max_pot`) until the program is audited.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;
use anchor_lang::system_program;

pub mod curve;

declare_id!("Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkg476zPFsLnS");

pub const MAX_OPTIONS: usize = 10;
pub const MAX_NAME_LEN: usize = 200;
pub const MAX_OPTION_NAME_LEN: usize = 32;
/// The outcome that voids a market and refunds everyone.
pub const INVALID: u8 = 255;

/// Hard limits no config can pass.
pub const MAX_PROTOCOL_FEE_BPS: u16 = 200; // 2%
pub const MAX_CREATOR_FEE_LIMIT_BPS: u16 = 500; // 5%
pub const MAX_SELL_TAX_BPS: u16 = 5000; // 50%

pub const CONFIG_SEED: &[u8] = b"config";
pub const MARKET_SEED: &[u8] = b"market";
pub const POSITION_SEED: &[u8] = b"position";
pub const VAULT_SEED: &[u8] = b"buyback";

/// Market status.
pub const OPEN: u8 = 0;
pub const PROPOSED: u8 = 1;
pub const DISPUTED: u8 = 2;
pub const RESOLVED: u8 = 3;
pub const VOIDED: u8 = 4;

#[program]
pub mod pfwa_markets {
    use super::*;

    /// One-time setup. The signer becomes the admin and funds the buyback vault's rent.
    pub fn initialize(ctx: Context<Initialize>, p: ConfigParams) -> Result<()> {
        p.validate()?;
        let rent = Rent::get()?.minimum_balance(0);
        let vault = &ctx.accounts.buyback_vault;
        if vault.lamports() < rent {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer { from: ctx.accounts.admin.to_account_info(), to: vault.to_account_info() },
                ),
                rent - vault.lamports(),
            )?;
        }
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.vault_bump = ctx.bumps.buyback_vault;
        c.bump = ctx.bumps.config;
        c.apply(&p);
        c.creation_paused = false;
        c.market_count = 0;
        c.current_day = 0;
        c.day_count = 0;
        Ok(())
    }

    /// Admin: change settings. Fields left as None stay as they are. New values apply to markets opened afterwards;
    /// a market keeps the curve and fees it was opened with. `max_pot` applies to every open market.
    pub fn update_config(ctx: Context<AdminOnly>, u: ConfigUpdate) -> Result<()> {
        let c = &mut ctx.accounts.config;
        let mut p = c.params();
        if let Some(v) = u.resolver { p.resolver = v; }
        if let Some(v) = u.treasury { p.treasury = v; }
        if let Some(v) = u.creation_fee { p.creation_fee = v; }
        if let Some(v) = u.protocol_fee_bps { p.protocol_fee_bps = v; }
        if let Some(v) = u.max_creator_fee_bps { p.max_creator_fee_bps = v; }
        if let Some(v) = u.protocol_treasury_bps { p.protocol_treasury_bps = v; }
        if let Some(v) = u.sell_tax_bps { p.sell_tax_bps = v; }
        if let Some(v) = u.sell_pot_bps { p.sell_pot_bps = v; }
        if let Some(v) = u.sell_protocol_bps { p.sell_protocol_bps = v; }
        if let Some(v) = u.sell_creator_bps { p.sell_creator_bps = v; }
        if let Some(v) = u.base_price { p.base_price = v; }
        if let Some(v) = u.doubling_shares { p.doubling_shares = v; }
        if let Some(v) = u.max_pot { p.max_pot = v; }
        if let Some(v) = u.dispute_window { p.dispute_window = v; }
        if let Some(v) = u.dispute_bond { p.dispute_bond = v; }
        if let Some(v) = u.resolve_timeout { p.resolve_timeout = v; }
        if let Some(v) = u.max_daily_markets { p.max_daily_markets = v; }
        if let Some(v) = u.relay_program { p.relay_program = v; }
        if let Some(v) = u.relay_config { p.relay_config = v; }
        if let Some(v) = u.relay_vault { p.relay_vault = v; }
        if let Some(v) = u.relay_deposit_discriminator { p.relay_deposit_discriminator = v; }
        p.validate()?;
        c.apply(&p);
        if let Some(v) = u.creation_paused { c.creation_paused = v; }
        if let Some(v) = u.new_admin {
            require!(v != Pubkey::default(), PfwaError::ZeroAddress);
            c.admin = v;
        }
        Ok(())
    }

    /// Anyone: open a market, paying the creation fee (split like the protocol fee).
    pub fn create_market(ctx: Context<CreateMarket>, p: MarketParams) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let fee = cfg.creation_fee;
        let to_treasury = curve::fee(fee, cfg.protocol_treasury_bps);
        let sys = ctx.accounts.system_program.to_account_info();
        let creator_info = ctx.accounts.creator.to_account_info();
        pay(&sys, &creator_info, &ctx.accounts.treasury.to_account_info(), to_treasury)?;
        pay(&sys, &creator_info, &ctx.accounts.buyback_vault.to_account_info(), fee - to_treasury)?;
        let creator = ctx.accounts.creator.key();
        open_market(&mut ctx.accounts.config, &mut ctx.accounts.market, ctx.bumps.market, creator, creator, p)
    }

    /// Resolver or admin: open a market with no creation fee. Its creator fees go to the treasury.
    pub fn create_relayer_market(ctx: Context<CreateRelayerMarket>, p: MarketParams) -> Result<()> {
        let signer = ctx.accounts.signer.key();
        let cfg = &ctx.accounts.config;
        require!(signer == cfg.resolver || signer == cfg.admin, PfwaError::NotResolver);
        let treasury = cfg.treasury;
        open_market(&mut ctx.accounts.config, &mut ctx.accounts.market, ctx.bumps.market, signer, treasury, p)
    }

    /// Buy exactly `shares` raw units (1 share = 1,000,000) of an option, paying at most `max_lamports` in total.
    pub fn buy(ctx: Context<Buy>, option: u8, shares: u64, max_lamports: u64) -> Result<()> {
        require!(shares > 0, PfwaError::ZeroAmount);
        do_buy(ctx, option, shares, max_lamports)
    }

    /// Spend at most `lamports` (fees included) on an option, for at least `min_shares`. Only what the shares cost
    /// is taken. For pay-from-any-chain, where the amount to spend is what arrived.
    pub fn buy_exact_in(ctx: Context<Buy>, option: u8, lamports: u64, min_shares: u64) -> Result<()> {
        let m = &ctx.accounts.market;
        require!((option as usize) < m.option_count as usize, PfwaError::InvalidOption);
        let supply = m.supplies[option as usize];
        let shares = curve::shares_for_lamports(m.curve, m.base_price, m.doubling_shares, supply, lamports, m.protocol_fee_bps, m.creator_fee_bps)
            .ok_or(PfwaError::MathOverflow)?;
        require!(shares > 0, PfwaError::ZeroAmount);
        require!(shares >= min_shares, PfwaError::Slippage);
        do_buy(ctx, option, shares, lamports)
    }

    /// Sell `shares` raw units back to the curve for at least `min_lamports`, after the sell tax.
    pub fn sell(ctx: Context<Sell>, option: u8, shares: u64, min_lamports: u64) -> Result<()> {
        require!(shares > 0, PfwaError::ZeroAmount);
        let now = Clock::get()?.unix_timestamp;
        trading_open(&ctx.accounts.market, now)?;
        let o = option as usize;
        require!(o < ctx.accounts.market.option_count as usize, PfwaError::InvalidOption);
        let pos = &ctx.accounts.position;
        require!(pos.shares >= shares, PfwaError::NotEnoughShares);

        let m = &ctx.accounts.market;
        let supply = m.supplies[o];
        let value = curve::proceeds_from_sell(m.curve, m.base_price, m.doubling_shares, supply, shares).ok_or(PfwaError::MathOverflow)?;
        let released_promise = curve::pro_rata(pos.promise, shares, pos.shares).ok_or(PfwaError::MathOverflow)?;
        let released_cost = curve::pro_rata(pos.cost, shares, pos.shares).ok_or(PfwaError::MathOverflow)?;
        let pot = m.pot()?;
        let room = curve::sell_room(pot, &m.promised[..m.option_count as usize], o, released_promise).ok_or(PfwaError::PromiseUncovered)?;
        let split = curve::split_sell(value, m.sell_tax_bps, m.sell_pot_bps, m.sell_creator_bps, room);
        require!(split.to_seller >= min_lamports, PfwaError::Slippage);
        let to_treasury = curve::fee(split.to_protocol, m.protocol_treasury_bps);
        let to_vault = split.to_protocol - to_treasury;

        let m = &mut ctx.accounts.market;
        m.reserves[o] = m.reserves[o].checked_sub(value).ok_or(PfwaError::ReserveTooLow)?;
        m.supplies[o] -= shares;
        m.bonus_pot = m.bonus_pot.checked_add(split.to_pot).ok_or(PfwaError::MathOverflow)?;
        m.creator_fees_owed = m.creator_fees_owed.checked_add(split.to_creator).ok_or(PfwaError::MathOverflow)?;
        m.promised[o] -= released_promise;
        m.total_cost = m.total_cost.saturating_sub(released_cost);
        m.check_promises()?;
        let (market_id, new_supply) = (m.id, m.supplies[o]);
        let spot = curve::spot_price(m.curve, m.base_price, m.doubling_shares, new_supply);

        let pos = &mut ctx.accounts.position;
        pos.shares -= shares;
        pos.promise -= released_promise;
        pos.cost -= released_cost;

        let market_info = ctx.accounts.market.to_account_info();
        move_lamports(&market_info, &ctx.accounts.seller.to_account_info(), split.to_seller)?;
        move_lamports(&market_info, &ctx.accounts.treasury.to_account_info(), to_treasury)?;
        move_lamports(&market_info, &ctx.accounts.buyback_vault.to_account_info(), to_vault)?;

        emit!(SharesSold {
            market_id,
            option,
            seller: ctx.accounts.seller.key(),
            shares,
            value,
            to_seller: split.to_seller,
            to_pot: split.to_pot,
            to_protocol: split.to_protocol,
            to_creator: split.to_creator,
        });
        emit!(PriceSnapshot { market_id, option, timestamp: now, spot_price: spot, supply: new_supply });
        Ok(())
    }

    /// Propose the outcome (an option, or `INVALID`). The resolver or admin can do it at any time; the creator once
    /// the market has ended. Trading stops while the proposal stands.
    pub fn propose(ctx: Context<Propose>, outcome: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &ctx.accounts.config;
        let m = &mut ctx.accounts.market;
        let s = ctx.accounts.signer.key();
        require!(m.status == OPEN, PfwaError::NotOpen);
        require!(outcome == INVALID || outcome < m.option_count, PfwaError::InvalidOption);
        let ended = now >= m.expiration_time;
        require!(s == cfg.resolver || s == cfg.admin || (s == m.creator && ended), PfwaError::NotResolver);
        m.status = PROPOSED;
        m.proposed_outcome = outcome;
        m.proposed_at = now;
        m.proposer = s;
        emit!(OutcomeProposed { market_id: m.id, outcome, proposer: s, timestamp: now });
        Ok(())
    }

    /// Anyone: dispute a proposal within the dispute window by posting the bond. The admin then settles the market.
    pub fn dispute(ctx: Context<Dispute>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &ctx.accounts.config;
        let m = &ctx.accounts.market;
        require!(m.status == PROPOSED, PfwaError::NotProposed);
        require!(now < m.proposed_at.saturating_add(cfg.dispute_window), PfwaError::DisputeWindowOver);
        let bond = cfg.dispute_bond;
        pay(&ctx.accounts.system_program.to_account_info(), &ctx.accounts.disputer.to_account_info(), &ctx.accounts.market.to_account_info(), bond)?;
        let m = &mut ctx.accounts.market;
        m.status = DISPUTED;
        m.disputer = ctx.accounts.disputer.key();
        m.dispute_bond = bond;
        emit!(OutcomeDisputed { market_id: m.id, disputer: m.disputer, bond });
        Ok(())
    }

    /// Anyone: settle a market on its proposed outcome once the dispute window has passed with no dispute.
    pub fn finalize(ctx: Context<Settle>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let window = ctx.accounts.config.dispute_window;
        let m = &ctx.accounts.market;
        require!(m.status == PROPOSED, PfwaError::NotProposed);
        require!(now >= m.proposed_at.saturating_add(window), PfwaError::DisputeWindowOpen);
        let outcome = m.proposed_outcome;
        settle(&mut ctx.accounts.market, &ctx.accounts.treasury.to_account_info(), outcome)
    }

    /// Admin: settle a disputed market. The bond goes back to the disputer if the outcome changed, otherwise to the
    /// treasury.
    pub fn settle_dispute(ctx: Context<SettleDispute>, outcome: u8) -> Result<()> {
        require!(ctx.accounts.signer.key() == ctx.accounts.config.admin, PfwaError::NotAdmin);
        let m = &ctx.accounts.market;
        require!(m.status == DISPUTED, PfwaError::NotDisputed);
        require!(outcome == INVALID || outcome < m.option_count, PfwaError::InvalidOption);
        let bond = m.dispute_bond;
        let changed = outcome != m.proposed_outcome;
        ctx.accounts.market.dispute_bond = 0;
        settle(&mut ctx.accounts.market, &ctx.accounts.treasury.to_account_info(), outcome)?;
        let market_info = ctx.accounts.market.to_account_info();
        let to = if changed { ctx.accounts.disputer.to_account_info() } else { ctx.accounts.treasury.to_account_info() };
        move_lamports(&market_info, &to, bond)
    }

    /// Anyone: void a market nobody settled in time (no proposal by its end plus the timeout, or a dispute the admin
    /// left unsettled that long). Everyone is refunded; a dispute bond goes back to the disputer.
    pub fn void_unresolved(ctx: Context<SettleDispute>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let timeout = ctx.accounts.config.resolve_timeout;
        let m = &ctx.accounts.market;
        let late = match m.status {
            OPEN => now >= m.expiration_time.saturating_add(timeout),
            DISPUTED => now >= m.proposed_at.saturating_add(timeout),
            _ => false,
        };
        require!(late, PfwaError::NotTimedOut);
        let bond = m.dispute_bond;
        ctx.accounts.market.dispute_bond = 0;
        settle(&mut ctx.accounts.market, &ctx.accounts.treasury.to_account_info(), INVALID)?;
        let market_info = ctx.accounts.market.to_account_info();
        move_lamports(&market_info, &ctx.accounts.disputer.to_account_info(), bond)
    }

    /// Collect a position after settlement and close it (its rent comes back too). A winning position gets its promise
    /// plus its share of the pot beyond every promise; on a void market every position gets back its share of the
    /// pot by what it paid in; a losing position just closes.
    pub fn claim(ctx: Context<Claim>, option: u8) -> Result<()> {
        let m = &ctx.accounts.market;
        let p = &ctx.accounts.position;
        let payout = match m.status {
            RESOLVED if option == m.winning_option => {
                curve::winner_payout(p.promise, p.shares, m.final_pot, m.final_promised, m.final_supply).ok_or(PfwaError::MathOverflow)?
            }
            RESOLVED => 0,
            VOIDED => curve::refund(p.cost, m.final_pot, m.final_cost),
            _ => return err!(PfwaError::NotSettled),
        };
        let m = &mut ctx.accounts.market;
        m.payout_left = m.payout_left.checked_sub(payout).ok_or(PfwaError::ReserveTooLow)?;
        let market_id = m.id;
        let market_info = ctx.accounts.market.to_account_info();
        move_lamports(&market_info, &ctx.accounts.owner.to_account_info(), payout)?;
        emit!(Claimed { market_id, option, owner: ctx.accounts.owner.key(), lamports: payout });
        Ok(())
    }

    /// Close an empty position (everything sold) to get its rent back.
    pub fn close_position(ctx: Context<ClosePosition>, _option: u8) -> Result<()> {
        let p = &ctx.accounts.position;
        require!(p.shares == 0 && p.promise == 0, PfwaError::PositionNotEmpty);
        Ok(())
    }

    /// Anyone: send a market's accrued creator fees to its fee recipient.
    pub fn claim_creator_fees(ctx: Context<ClaimCreatorFees>) -> Result<()> {
        let amount = ctx.accounts.market.creator_fees_owed;
        require!(amount > 0, PfwaError::ZeroAmount);
        ctx.accounts.market.creator_fees_owed = 0;
        let market_info = ctx.accounts.market.to_account_info();
        move_lamports(&market_info, &ctx.accounts.fee_recipient.to_account_info(), amount)?;
        emit!(CreatorFeesClaimed { market_id: ctx.accounts.market.id, recipient: ctx.accounts.fee_recipient.key(), lamports: amount });
        Ok(())
    }

    /// Creator or admin: lower a market's creator fee. It can never go up.
    pub fn lower_creator_fee(ctx: Context<MarketSigner>, new_fee_bps: u16) -> Result<()> {
        let s = ctx.accounts.signer.key();
        let m = &mut ctx.accounts.market;
        require!(s == m.creator || s == ctx.accounts.config.admin, PfwaError::NotCreator);
        require!(new_fee_bps <= m.creator_fee_bps, PfwaError::FeeCanOnlyGoDown);
        m.creator_fee_bps = new_fee_bps;
        Ok(())
    }

    /// Admin: pause or resume trading on a market.
    pub fn set_market_paused(ctx: Context<MarketSigner>, paused: bool) -> Result<()> {
        require!(ctx.accounts.signer.key() == ctx.accounts.config.admin, PfwaError::NotAdmin);
        ctx.accounts.market.paused = paused;
        emit!(MarketPaused { market_id: ctx.accounts.market.id, paused });
        Ok(())
    }

    /// Resolver or admin: send `lamports` from the buyback vault into Relay, to buy $PFWA on Robinhood Chain. The
    /// program builds the deposit itself; the caller supplies only Relay's request id from its quote, which fixes
    /// the destination. The SOL can only go to the Relay accounts in the config, and exactly `lamports` must leave.
    pub fn buyback(ctx: Context<Buyback>, lamports: u64, request_id: [u8; 32]) -> Result<()> {
        let cfg = &ctx.accounts.config;
        let s = ctx.accounts.signer.key();
        require!(s == cfg.resolver || s == cfg.admin, PfwaError::NotResolver);
        require!(lamports > 0, PfwaError::ZeroAmount);
        let vault = ctx.accounts.buyback_vault.to_account_info();
        let before = vault.lamports();
        let keep = Rent::get()?.minimum_balance(0);
        require!(before.saturating_sub(keep) >= lamports, PfwaError::ReserveTooLow);

        let mut data = Vec::with_capacity(48);
        data.extend_from_slice(&cfg.relay_deposit_discriminator);
        data.extend_from_slice(&lamports.to_le_bytes());
        data.extend_from_slice(&request_id);
        let ix = Instruction {
            program_id: cfg.relay_program,
            accounts: vec![
                AccountMeta::new_readonly(cfg.relay_config, false),
                AccountMeta::new(vault.key(), true),
                AccountMeta::new_readonly(vault.key(), false),
                AccountMeta::new(cfg.relay_vault, false),
                AccountMeta::new_readonly(system_program::ID, false),
            ],
            data,
        };
        let bump = [cfg.vault_bump];
        let seeds: &[&[u8]] = &[VAULT_SEED, &bump];
        invoke_signed(
            &ix,
            &[
                ctx.accounts.relay_config.to_account_info(),
                vault.clone(),
                ctx.accounts.relay_vault.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
                ctx.accounts.relay_program.to_account_info(),
            ],
            &[seeds],
        )?;
        require!(before - vault.lamports() == lamports, PfwaError::BuybackAmountMismatch);
        emit!(BuybackSent { lamports, request_id });
        Ok(())
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared logic
// ─────────────────────────────────────────────────────────────────────────────

fn open_market(cfg: &mut Account<Config>, m: &mut Account<Market>, bump: u8, creator: Pubkey, fee_recipient: Pubkey, p: MarketParams) -> Result<()> {
    require!(!cfg.creation_paused, PfwaError::CreationPaused);
    require!(p.option_names.len() >= 2 && p.option_names.len() <= MAX_OPTIONS, PfwaError::OptionCount);
    require!(!p.name.is_empty() && p.name.len() <= MAX_NAME_LEN, PfwaError::NameLength);
    for n in &p.option_names {
        require!(!n.is_empty() && n.len() <= MAX_OPTION_NAME_LEN, PfwaError::NameLength);
    }
    require!(p.market_type <= 2, PfwaError::InvalidMarketType);
    require!(curve::valid_curve(p.curve), PfwaError::BadCurve);
    require!(p.creator_fee_bps <= cfg.max_creator_fee_bps, PfwaError::FeeTooHigh);
    require!(p.promise_bps as u128 <= curve::BPS, PfwaError::BadPromise);
    let now = Clock::get()?.unix_timestamp;
    require!(p.expiration_time > now, PfwaError::ExpiryInPast);

    let today = now / 86_400;
    if cfg.current_day != today {
        cfg.current_day = today;
        cfg.day_count = 0;
    }
    require!(cfg.day_count < cfg.max_daily_markets, PfwaError::DailyLimit);
    cfg.day_count += 1;
    let id = cfg.market_count;
    cfg.market_count += 1;

    m.id = id;
    m.creator = creator;
    m.fee_recipient = fee_recipient;
    m.market_type = p.market_type;
    m.name = p.name.clone();
    m.option_count = p.option_names.len() as u8;
    m.option_names = p.option_names.clone();
    m.expiration_time = p.expiration_time;
    m.curve = p.curve;
    m.base_price = cfg.base_price;
    m.doubling_shares = cfg.doubling_shares;
    m.protocol_fee_bps = cfg.protocol_fee_bps;
    m.creator_fee_bps = p.creator_fee_bps;
    m.protocol_treasury_bps = cfg.protocol_treasury_bps;
    m.sell_tax_bps = cfg.sell_tax_bps;
    m.sell_pot_bps = cfg.sell_pot_bps;
    m.sell_creator_bps = cfg.sell_creator_bps;
    m.promise_bps = p.promise_bps;
    m.status = OPEN;
    m.paused = false;
    m.bump = bump;

    emit!(MarketCreated {
        market_id: id,
        market: m.key(),
        creator,
        name: p.name,
        option_names: p.option_names,
        expiration_time: p.expiration_time,
        market_type: p.market_type,
        curve: p.curve,
        creator_fee_bps: p.creator_fee_bps,
        promise_bps: p.promise_bps,
    });
    Ok(())
}

fn trading_open(m: &Market, now: i64) -> Result<()> {
    require!(m.status == OPEN, PfwaError::NotOpen);
    require!(!m.paused, PfwaError::TradingPaused);
    require!(now < m.expiration_time, PfwaError::MarketEnded);
    Ok(())
}

fn do_buy(ctx: Context<Buy>, option: u8, shares: u64, max_lamports: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    trading_open(&ctx.accounts.market, now)?;
    let o = option as usize;
    require!(o < ctx.accounts.market.option_count as usize, PfwaError::InvalidOption);

    let m = &ctx.accounts.market;
    let supply = m.supplies[o];
    let raw = curve::cost_to_buy(m.curve, m.base_price, m.doubling_shares, supply, shares).ok_or(PfwaError::MathOverflow)?;
    require!(raw > 0, PfwaError::ZeroAmount);
    let protocol = curve::fee(raw, m.protocol_fee_bps);
    let creator = curve::fee(raw, m.creator_fee_bps);
    let total = raw.checked_add(protocol).and_then(|v| v.checked_add(creator)).ok_or(PfwaError::MathOverflow)?;
    require!(total <= max_lamports, PfwaError::Slippage);
    let pot_after = m.pot()?.checked_add(raw).ok_or(PfwaError::MathOverflow)?;
    let cap = ctx.accounts.config.max_pot;
    require!(cap == 0 || pot_after <= cap, PfwaError::MarketFull);
    let supply_after = supply.checked_add(shares).ok_or(PfwaError::MathOverflow)?;
    let promise = curve::promise_for_buy(pot_after, m.promised[o], supply_after, shares, raw, m.promise_bps).ok_or(PfwaError::MathOverflow)?;
    let to_treasury = curve::fee(protocol, m.protocol_treasury_bps);

    // The curve cost and the creator fee go to the market; the protocol fee to the treasury and the buyback vault.
    let sys = ctx.accounts.system_program.to_account_info();
    let buyer = ctx.accounts.buyer.to_account_info();
    pay(&sys, &buyer, &ctx.accounts.market.to_account_info(), raw + creator)?;
    pay(&sys, &buyer, &ctx.accounts.treasury.to_account_info(), to_treasury)?;
    pay(&sys, &buyer, &ctx.accounts.buyback_vault.to_account_info(), protocol - to_treasury)?;

    let market_key = ctx.accounts.market.key();
    let m = &mut ctx.accounts.market;
    m.supplies[o] = supply_after;
    m.reserves[o] = m.reserves[o].checked_add(raw).ok_or(PfwaError::MathOverflow)?;
    m.promised[o] = m.promised[o].checked_add(promise).ok_or(PfwaError::MathOverflow)?;
    m.total_cost = m.total_cost.checked_add(raw).ok_or(PfwaError::MathOverflow)?;
    m.creator_fees_owed = m.creator_fees_owed.checked_add(creator).ok_or(PfwaError::MathOverflow)?;
    m.check_promises()?;
    let market_id = m.id;
    let spot = curve::spot_price(m.curve, m.base_price, m.doubling_shares, supply_after);

    let pos = &mut ctx.accounts.position;
    if pos.shares == 0 && pos.cost == 0 {
        pos.market = market_key;
        pos.owner = ctx.accounts.buyer.key();
        pos.option = option;
        pos.bump = ctx.bumps.position;
    }
    pos.shares = pos.shares.checked_add(shares).ok_or(PfwaError::MathOverflow)?;
    pos.promise = pos.promise.checked_add(promise).ok_or(PfwaError::MathOverflow)?;
    pos.cost = pos.cost.checked_add(raw).ok_or(PfwaError::MathOverflow)?;

    emit!(SharesBought { market_id, option, buyer: ctx.accounts.buyer.key(), shares, cost: raw, protocol_fee: protocol, creator_fee: creator, promise });
    emit!(PriceSnapshot { market_id, option, timestamp: now, spot_price: spot, supply: supply_after });
    Ok(())
}

/// Fix a market's payout. Invalid, or a winner nobody holds, voids it: everyone is refunded by what they paid in.
fn settle(m: &mut Account<Market>, treasury: &AccountInfo, outcome: u8) -> Result<()> {
    let pot = m.pot()?;
    let void = outcome == INVALID || m.supplies[outcome as usize] == 0;
    if void {
        m.status = VOIDED;
        m.final_pot = pot;
        m.final_cost = m.total_cost;
        m.payout_left = pot;
        if m.total_cost == 0 {
            // No positions left to refund: whatever is in the pot (sell taxes) goes to the treasury.
            m.payout_left = 0;
        }
    } else {
        let w = outcome as usize;
        m.status = RESOLVED;
        m.winning_option = outcome;
        m.final_pot = pot;
        m.final_promised = m.promised[w];
        m.final_supply = m.supplies[w];
        m.payout_left = pot;
    }
    let to_treasury = if void && m.total_cost == 0 { pot } else { 0 };
    m.reserves = [0; MAX_OPTIONS];
    m.bonus_pot = 0;
    emit!(MarketSettled { market_id: m.id, outcome, voided: void, pot });
    let market_info = m.to_account_info();
    move_lamports(&market_info, treasury, to_treasury)
}

/// A system transfer from a signer. Skips zero.
fn pay<'a>(system: &AccountInfo<'a>, from: &AccountInfo<'a>, to: &AccountInfo<'a>, lamports: u64) -> Result<()> {
    if lamports == 0 {
        return Ok(());
    }
    system_program::transfer(CpiContext::new(system.clone(), system_program::Transfer { from: from.clone(), to: to.clone() }), lamports)
}

/// Move lamports out of an account this program owns. Only called after every CPI in the instruction.
fn move_lamports(from: &AccountInfo, to: &AccountInfo, amount: u64) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let f = from.lamports();
    let t = to.lamports();
    **from.try_borrow_mut_lamports()? = f.checked_sub(amount).ok_or(PfwaError::ReserveTooLow)?;
    **to.try_borrow_mut_lamports()? = t.checked_add(amount).ok_or(PfwaError::MathOverflow)?;
    Ok(())
}

// ─────────────────────────────────────────────────────────────────────────────
// State
// ─────────────────────────────────────────────────────────────────────────────

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    /// The bot that proposes outcomes, opens protocol markets and runs buybacks.
    pub resolver: Pubkey,
    pub treasury: Pubkey,
    /// Lamports to open a market, split like the protocol fee.
    pub creation_fee: u64,
    /// Protocol fee on every buy, in basis points (50 = 0.5%).
    pub protocol_fee_bps: u16,
    /// The most a creator can set as their fee on buys.
    pub max_creator_fee_bps: u16,
    /// The treasury's part of every protocol cut; the rest goes to the $PFWA buyback vault.
    pub protocol_treasury_bps: u16,
    /// Minimum sell tax before the deadline. Always above the protocol fee plus the most a creator can charge.
    pub sell_tax_bps: u16,
    /// How the minimum sell tax splits. The three add up to 10,000.
    pub sell_pot_bps: u16,
    pub sell_protocol_bps: u16,
    pub sell_creator_bps: u16,
    /// New markets' curve: the first share's price (lamports per whole share) and the supply (raw units) at which
    /// the price has doubled.
    pub base_price: u64,
    pub doubling_shares: u64,
    /// The most a market's pot may hold, in lamports. 0 = no limit.
    pub max_pot: u64,
    /// Seconds after a proposal during which anyone can dispute it.
    pub dispute_window: i64,
    /// Lamports a disputer posts.
    pub dispute_bond: u64,
    /// Seconds after a market's end (or a dispute) before anyone can void it, if it is still unsettled.
    pub resolve_timeout: i64,
    pub max_daily_markets: u32,
    pub creation_paused: bool,
    pub market_count: u64,
    pub current_day: i64,
    pub day_count: u32,
    /// Relay's Solana deposit: its program, config and vault accounts, and the deposit instruction's discriminator.
    pub relay_program: Pubkey,
    pub relay_config: Pubkey,
    pub relay_vault: Pubkey,
    pub relay_deposit_discriminator: [u8; 8],
    pub vault_bump: u8,
    pub bump: u8,
}

impl Config {
    fn params(&self) -> ConfigParams {
        ConfigParams {
            resolver: self.resolver,
            treasury: self.treasury,
            creation_fee: self.creation_fee,
            protocol_fee_bps: self.protocol_fee_bps,
            max_creator_fee_bps: self.max_creator_fee_bps,
            protocol_treasury_bps: self.protocol_treasury_bps,
            sell_tax_bps: self.sell_tax_bps,
            sell_pot_bps: self.sell_pot_bps,
            sell_protocol_bps: self.sell_protocol_bps,
            sell_creator_bps: self.sell_creator_bps,
            base_price: self.base_price,
            doubling_shares: self.doubling_shares,
            max_pot: self.max_pot,
            dispute_window: self.dispute_window,
            dispute_bond: self.dispute_bond,
            resolve_timeout: self.resolve_timeout,
            max_daily_markets: self.max_daily_markets,
            relay_program: self.relay_program,
            relay_config: self.relay_config,
            relay_vault: self.relay_vault,
            relay_deposit_discriminator: self.relay_deposit_discriminator,
        }
    }

    fn apply(&mut self, p: &ConfigParams) {
        self.resolver = p.resolver;
        self.treasury = p.treasury;
        self.creation_fee = p.creation_fee;
        self.protocol_fee_bps = p.protocol_fee_bps;
        self.max_creator_fee_bps = p.max_creator_fee_bps;
        self.protocol_treasury_bps = p.protocol_treasury_bps;
        self.sell_tax_bps = p.sell_tax_bps;
        self.sell_pot_bps = p.sell_pot_bps;
        self.sell_protocol_bps = p.sell_protocol_bps;
        self.sell_creator_bps = p.sell_creator_bps;
        self.base_price = p.base_price;
        self.doubling_shares = p.doubling_shares;
        self.max_pot = p.max_pot;
        self.dispute_window = p.dispute_window;
        self.dispute_bond = p.dispute_bond;
        self.resolve_timeout = p.resolve_timeout;
        self.max_daily_markets = p.max_daily_markets;
        self.relay_program = p.relay_program;
        self.relay_config = p.relay_config;
        self.relay_vault = p.relay_vault;
        self.relay_deposit_discriminator = p.relay_deposit_discriminator;
    }
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub id: u64,
    pub creator: Pubkey,
    /// Receives the creator fees: the creator, or the treasury on protocol markets.
    pub fee_recipient: Pubkey,
    /// 0 binary, 1 multi-option, 2 custom (labels only).
    pub market_type: u8,
    #[max_len(MAX_NAME_LEN)]
    pub name: String,
    #[max_len(MAX_OPTIONS, MAX_OPTION_NAME_LEN)]
    pub option_names: Vec<String>,
    pub option_count: u8,
    pub expiration_time: i64,
    // Fixed when the market opens.
    pub curve: u8,
    pub base_price: u64,
    pub doubling_shares: u64,
    pub protocol_fee_bps: u16,
    /// The only setting that can change later, and only down.
    pub creator_fee_bps: u16,
    pub protocol_treasury_bps: u16,
    pub sell_tax_bps: u16,
    pub sell_pot_bps: u16,
    pub sell_creator_bps: u16,
    /// How much of their share of the pot above their cost a buyer is promised (10,000 = all of it).
    pub promise_bps: u16,
    // Trading state.
    pub supplies: [u64; MAX_OPTIONS],
    /// Lamports each option's curve holds; always `reserve_at(supply)`.
    pub reserves: [u64; MAX_OPTIONS],
    /// What each option's holders are promised in total if it wins.
    pub promised: [u64; MAX_OPTIONS],
    /// Sell taxes kept for the winners.
    pub bonus_pot: u64,
    /// What every open position paid in (curve cost), for refunds if the market is voided.
    pub total_cost: u64,
    pub creator_fees_owed: u64,
    pub paused: bool,
    // Resolution.
    pub status: u8,
    pub proposed_outcome: u8,
    pub proposed_at: i64,
    pub proposer: Pubkey,
    pub disputer: Pubkey,
    pub dispute_bond: u64,
    pub winning_option: u8,
    pub final_pot: u64,
    pub final_promised: u64,
    pub final_supply: u64,
    pub final_cost: u64,
    /// Lamports still owed to positions after settlement.
    pub payout_left: u64,
    pub bump: u8,
}

impl Market {
    /// Every option's reserve plus the winners' pot.
    pub fn pot(&self) -> Result<u64> {
        self.reserves[..self.option_count as usize]
            .iter()
            .try_fold(self.bonus_pot, |acc, r| acc.checked_add(*r))
            .ok_or(error!(PfwaError::MathOverflow))
    }

    /// The pot must cover every option's promises.
    pub fn check_promises(&self) -> Result<()> {
        let pot = self.pot()?;
        for p in &self.promised[..self.option_count as usize] {
            require!(*p <= pot, PfwaError::PromiseUncovered);
        }
        Ok(())
    }
}

/// One wallet's holding in one option of one market.
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub market: Pubkey,
    pub owner: Pubkey,
    pub option: u8,
    /// Raw units (1 share = 1,000,000).
    pub shares: u64,
    /// Lamports this position is promised at least, if its option wins.
    pub promise: u64,
    /// Curve cost paid in for the shares still held.
    pub cost: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct MarketParams {
    pub name: String,
    pub option_names: Vec<String>,
    pub expiration_time: i64,
    pub market_type: u8,
    /// 0 Steep (linear), 1 Balanced (square root), 2 Gentle (log).
    pub curve: u8,
    pub creator_fee_bps: u16,
    /// 10,000 Strong, 5,000 Balanced, 0 None (a buyer is promised only their cost back).
    pub promise_bps: u16,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ConfigParams {
    pub resolver: Pubkey,
    pub treasury: Pubkey,
    pub creation_fee: u64,
    pub protocol_fee_bps: u16,
    pub max_creator_fee_bps: u16,
    pub protocol_treasury_bps: u16,
    pub sell_tax_bps: u16,
    pub sell_pot_bps: u16,
    pub sell_protocol_bps: u16,
    pub sell_creator_bps: u16,
    pub base_price: u64,
    pub doubling_shares: u64,
    pub max_pot: u64,
    pub dispute_window: i64,
    pub dispute_bond: u64,
    pub resolve_timeout: i64,
    pub max_daily_markets: u32,
    pub relay_program: Pubkey,
    pub relay_config: Pubkey,
    pub relay_vault: Pubkey,
    pub relay_deposit_discriminator: [u8; 8],
}

impl ConfigParams {
    fn validate(&self) -> Result<()> {
        require!(self.resolver != Pubkey::default() && self.treasury != Pubkey::default(), PfwaError::ZeroAddress);
        require!(self.protocol_fee_bps <= MAX_PROTOCOL_FEE_BPS, PfwaError::FeeTooHigh);
        require!(self.max_creator_fee_bps <= MAX_CREATOR_FEE_LIMIT_BPS, PfwaError::FeeTooHigh);
        require!(self.protocol_treasury_bps as u128 <= curve::BPS, PfwaError::BadSplit);
        // Selling always costs more than buying.
        require!(self.sell_tax_bps > self.protocol_fee_bps + self.max_creator_fee_bps, PfwaError::SellTaxTooLow);
        require!(self.sell_tax_bps <= MAX_SELL_TAX_BPS, PfwaError::FeeTooHigh);
        let split = self.sell_pot_bps as u128 + self.sell_protocol_bps as u128 + self.sell_creator_bps as u128;
        require!(split == curve::BPS, PfwaError::BadSplit);
        require!(self.base_price > 0 && self.doubling_shares > 0, PfwaError::BadCurve);
        require!(self.dispute_window >= 0 && self.resolve_timeout > 0, PfwaError::BadTiming);
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Default)]
pub struct ConfigUpdate {
    pub new_admin: Option<Pubkey>,
    pub resolver: Option<Pubkey>,
    pub treasury: Option<Pubkey>,
    pub creation_fee: Option<u64>,
    pub protocol_fee_bps: Option<u16>,
    pub max_creator_fee_bps: Option<u16>,
    pub protocol_treasury_bps: Option<u16>,
    pub sell_tax_bps: Option<u16>,
    pub sell_pot_bps: Option<u16>,
    pub sell_protocol_bps: Option<u16>,
    pub sell_creator_bps: Option<u16>,
    pub base_price: Option<u64>,
    pub doubling_shares: Option<u64>,
    pub max_pot: Option<u64>,
    pub dispute_window: Option<i64>,
    pub dispute_bond: Option<u64>,
    pub resolve_timeout: Option<i64>,
    pub max_daily_markets: Option<u32>,
    pub creation_paused: Option<bool>,
    pub relay_program: Option<Pubkey>,
    pub relay_config: Option<Pubkey>,
    pub relay_vault: Option<Pubkey>,
    pub relay_deposit_discriminator: Option<[u8; 8]>,
}

// ─────────────────────────────────────────────────────────────────────────────
// Accounts
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    /// The $PFWA buyback vault: a system account only this program can sign for.
    #[account(mut, seeds = [VAULT_SEED], bump)]
    pub buyback_vault: SystemAccount<'info>,
    /// Only the wallet that controls program updates can set the program up, so nobody can claim it first.
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ PfwaError::NotUpgradeAuthority)]
    pub program: Program<'info, crate::program::PfwaMarkets>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ PfwaError::NotUpgradeAuthority)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ PfwaError::NotAdmin)]
    pub config: Account<'info, Config>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct CreateMarket<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = creator, space = 8 + Market::INIT_SPACE, seeds = [MARKET_SEED, &config.market_count.to_le_bytes()], bump)]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub creator: Signer<'info>,
    /// CHECK: the configured treasury.
    #[account(mut, address = config.treasury @ PfwaError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    #[account(mut, seeds = [VAULT_SEED], bump = config.vault_bump)]
    pub buyback_vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateRelayerMarket<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = signer, space = 8 + Market::INIT_SPACE, seeds = [MARKET_SEED, &config.market_count.to_le_bytes()], bump)]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub signer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(option: u8)]
pub struct Buy<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        init_if_needed,
        payer = buyer,
        space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, market.key().as_ref(), buyer.key().as_ref(), &[option]],
        bump
    )]
    pub position: Account<'info, Position>,
    #[account(mut)]
    pub buyer: Signer<'info>,
    /// CHECK: the configured treasury.
    #[account(mut, address = config.treasury @ PfwaError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    #[account(mut, seeds = [VAULT_SEED], bump = config.vault_bump)]
    pub buyback_vault: SystemAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(option: u8)]
pub struct Sell<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [POSITION_SEED, market.key().as_ref(), seller.key().as_ref(), &[option]], bump = position.bump)]
    pub position: Account<'info, Position>,
    #[account(mut)]
    pub seller: Signer<'info>,
    /// CHECK: the configured treasury.
    #[account(mut, address = config.treasury @ PfwaError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    #[account(mut, seeds = [VAULT_SEED], bump = config.vault_bump)]
    pub buyback_vault: SystemAccount<'info>,
}

#[derive(Accounts)]
pub struct Propose<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct Dispute<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub disputer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// CHECK: the configured treasury.
    #[account(mut, address = config.treasury @ PfwaError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
}

/// Settling a dispute (admin) and voiding a late market (anyone) both may return the dispute bond.
#[derive(Accounts)]
pub struct SettleDispute<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// The admin for `settle_dispute`; anyone for `void_unresolved`.
    pub signer: Signer<'info>,
    /// CHECK: must be the market's disputer (any account if there was no dispute).
    #[account(mut, constraint = market.disputer == Pubkey::default() || disputer.key() == market.disputer @ PfwaError::WrongDisputer)]
    pub disputer: UncheckedAccount<'info>,
    /// CHECK: the configured treasury.
    #[account(mut, address = config.treasury @ PfwaError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(option: u8)]
pub struct Claim<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, close = owner, seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref(), &[option]], bump = position.bump)]
    pub position: Account<'info, Position>,
    #[account(mut)]
    pub owner: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(option: u8)]
pub struct ClosePosition<'info> {
    #[account(seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, close = owner, seeds = [POSITION_SEED, market.key().as_ref(), owner.key().as_ref(), &[option]], bump = position.bump)]
    pub position: Account<'info, Position>,
    #[account(mut)]
    pub owner: Signer<'info>,
}

#[derive(Accounts)]
pub struct ClaimCreatorFees<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    /// CHECK: must be the market's fee recipient.
    #[account(mut, address = market.fee_recipient @ PfwaError::NotCreator)]
    pub fee_recipient: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct MarketSigner<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct Buyback<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [VAULT_SEED], bump = config.vault_bump)]
    pub buyback_vault: SystemAccount<'info>,
    pub signer: Signer<'info>,
    /// CHECK: Relay's deposit program, from the config.
    #[account(executable, address = config.relay_program @ PfwaError::WrongRelay)]
    pub relay_program: UncheckedAccount<'info>,
    /// CHECK: Relay's config account, from the config.
    #[account(address = config.relay_config @ PfwaError::WrongRelay)]
    pub relay_config: UncheckedAccount<'info>,
    /// CHECK: Relay's vault, from the config.
    #[account(mut, address = config.relay_vault @ PfwaError::WrongRelay)]
    pub relay_vault: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

// ─────────────────────────────────────────────────────────────────────────────
// Events (the indexer reads these)
// ─────────────────────────────────────────────────────────────────────────────

#[event]
pub struct MarketCreated {
    pub market_id: u64,
    pub market: Pubkey,
    pub creator: Pubkey,
    pub name: String,
    pub option_names: Vec<String>,
    pub expiration_time: i64,
    pub market_type: u8,
    pub curve: u8,
    pub creator_fee_bps: u16,
    pub promise_bps: u16,
}

#[event]
pub struct SharesBought {
    pub market_id: u64,
    pub option: u8,
    pub buyer: Pubkey,
    pub shares: u64,
    /// Curve cost before fees.
    pub cost: u64,
    pub protocol_fee: u64,
    pub creator_fee: u64,
    /// The payout this buy locked in if the option wins.
    pub promise: u64,
}

#[event]
pub struct SharesSold {
    pub market_id: u64,
    pub option: u8,
    pub seller: Pubkey,
    pub shares: u64,
    /// Curve value before the sell tax.
    pub value: u64,
    pub to_seller: u64,
    pub to_pot: u64,
    pub to_protocol: u64,
    pub to_creator: u64,
}

#[event]
pub struct PriceSnapshot {
    pub market_id: u64,
    pub option: u8,
    pub timestamp: i64,
    /// Lamports per whole share.
    pub spot_price: u64,
    pub supply: u64,
}

#[event]
pub struct OutcomeProposed {
    pub market_id: u64,
    pub outcome: u8,
    pub proposer: Pubkey,
    pub timestamp: i64,
}

#[event]
pub struct OutcomeDisputed {
    pub market_id: u64,
    pub disputer: Pubkey,
    pub bond: u64,
}

#[event]
pub struct MarketSettled {
    pub market_id: u64,
    /// The winning option, or 255 if the market was voided as invalid.
    pub outcome: u8,
    pub voided: bool,
    pub pot: u64,
}

#[event]
pub struct Claimed {
    pub market_id: u64,
    pub option: u8,
    pub owner: Pubkey,
    pub lamports: u64,
}

#[event]
pub struct CreatorFeesClaimed {
    pub market_id: u64,
    pub recipient: Pubkey,
    pub lamports: u64,
}

#[event]
pub struct MarketPaused {
    pub market_id: u64,
    pub paused: bool,
}

#[event]
pub struct BuybackSent {
    pub lamports: u64,
    pub request_id: [u8; 32],
}

#[error_code]
pub enum PfwaError {
    #[msg("Only the admin can do this")]
    NotAdmin,
    #[msg("Only the program's upgrade authority can set it up")]
    NotUpgradeAuthority,
    #[msg("Only the market's creator or the admin can do this")]
    NotCreator,
    #[msg("You can't resolve this market")]
    NotResolver,
    #[msg("Market creation is paused")]
    CreationPaused,
    #[msg("A market needs 2 to 10 options")]
    OptionCount,
    #[msg("Name is empty or too long")]
    NameLength,
    #[msg("Unknown market type")]
    InvalidMarketType,
    #[msg("The deadline is in the past")]
    ExpiryInPast,
    #[msg("Today's market limit is reached")]
    DailyLimit,
    #[msg("No such option")]
    InvalidOption,
    #[msg("Amount is zero")]
    ZeroAmount,
    #[msg("Trading is paused on this market")]
    TradingPaused,
    #[msg("This market has ended")]
    MarketEnded,
    #[msg("This market isn't open for trading")]
    NotOpen,
    #[msg("This market has no outcome proposed")]
    NotProposed,
    #[msg("This market isn't disputed")]
    NotDisputed,
    #[msg("The dispute window has closed")]
    DisputeWindowOver,
    #[msg("The dispute window is still open")]
    DisputeWindowOpen,
    #[msg("This market can't be voided yet")]
    NotTimedOut,
    #[msg("This market isn't settled yet")]
    NotSettled,
    #[msg("That isn't the disputer")]
    WrongDisputer,
    #[msg("You don't hold that many shares")]
    NotEnoughShares,
    #[msg("The position still holds shares")]
    PositionNotEmpty,
    #[msg("The price moved past your limit")]
    Slippage,
    #[msg("This market is full until the program is audited")]
    MarketFull,
    #[msg("Not enough SOL for this")]
    ReserveTooLow,
    #[msg("This would leave a promise uncovered")]
    PromiseUncovered,
    #[msg("Fees can only be lowered")]
    FeeCanOnlyGoDown,
    #[msg("Fee is above the maximum")]
    FeeTooHigh,
    #[msg("The sell tax must be higher than the buy fees")]
    SellTaxTooLow,
    #[msg("Splits must add up to 100%")]
    BadSplit,
    #[msg("Unknown curve, or a curve with no price")]
    BadCurve,
    #[msg("Promise strength is above 100%")]
    BadPromise,
    #[msg("Dispute window or timeout out of range")]
    BadTiming,
    #[msg("Address can't be empty")]
    ZeroAddress,
    #[msg("That isn't the treasury")]
    WrongTreasury,
    #[msg("That isn't Relay's account from the config")]
    WrongRelay,
    #[msg("The buyback moved the wrong amount")]
    BuybackAmountMismatch,
    #[msg("Number too large")]
    MathOverflow,
}
