//! PFWA bonding curve prediction markets on Solana.
//!
//! A port of PFWAMarketFactory + BondingCurveToken (Robinhood Chain) to one Anchor program:
//! - A market is an account owned by this program; it also holds the market's SOL.
//! - Each option is an SPL token mint (6 decimals) whose mint authority is the market account.
//! - Every option has its own linear bonding curve and its own reserve. Buying mints shares, selling burns them.
//! - When a market resolves, every option's reserve plus the early-sell bonus pot is paid to the winning option's
//!   holders at one fixed price per share, so it doesn't matter when they claim.
//!
//! Behaviour that matches the Solidity version: fees per mille to the creator and the platform on every buy, a penalty
//! on sells before expiration (half to the platform, half to the winners' pot), no trading during the grace period
//! after expiration, trading again after it if nobody resolved the market, fees that can only be lowered, creation
//! fee and daily cap, relayer markets with no creation fee, admin pause.
//! Differences, all Solana-specific: creator fees accrue in the market and anyone can send them to the creator (so a
//! closed creator wallet can't block trading); the creation fee goes to the treasury (no $PFWA on Solana yet to buy
//! back); buys and sells take a slippage limit.

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Burn, Mint, MintTo, Token, TokenAccount};

pub mod curve;

declare_id!("Fg6PaFpoGXkYsidMpWTK6W2BeZ7FEfcYkg476zPFsLnS");

pub const MAX_OPTIONS: usize = 10;
pub const MAX_NAME_LEN: usize = 200;
pub const MAX_OPTION_NAME_LEN: usize = 32;
pub const SHARE_DECIMALS: u8 = 6;
/// Highest fee per side, per mille (5%). The Solidity version had no cap; this one stops a fat-fingered setting.
pub const MAX_FEE_PER_MILLE: u16 = 50;
/// Highest early-sell penalty, per mille (25%).
pub const MAX_SELL_FEE_PER_MILLE: u16 = 250;

pub const CONFIG_SEED: &[u8] = b"config";
pub const MARKET_SEED: &[u8] = b"market";
pub const OPTION_SEED: &[u8] = b"option";

#[program]
pub mod pfwa_markets {
    use super::*;

    /// One-time setup. The signer becomes the admin.
    pub fn initialize(ctx: Context<Initialize>, p: ConfigParams) -> Result<()> {
        p.validate()?;
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.relayer = p.relayer;
        c.treasury = p.treasury;
        c.creation_fee = p.creation_fee;
        c.default_base_price = p.default_base_price;
        c.default_slope = p.default_slope;
        c.default_fee_per_mille = p.default_fee_per_mille;
        c.default_sell_fee_per_mille = p.default_sell_fee_per_mille;
        c.post_expiration_grace = p.post_expiration_grace;
        c.max_daily_markets = p.max_daily_markets;
        c.creation_paused = false;
        c.market_count = 0;
        c.current_day = 0;
        c.day_count = 0;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    /// Admin: change any setting. Fields left as None stay as they are.
    pub fn update_config(ctx: Context<AdminOnly>, u: ConfigUpdate) -> Result<()> {
        let c = &mut ctx.accounts.config;
        if let Some(v) = u.new_admin { c.admin = v; }
        if let Some(v) = u.relayer { c.relayer = v; }
        if let Some(v) = u.treasury { c.treasury = v; }
        if let Some(v) = u.creation_fee { c.creation_fee = v; }
        if let Some(v) = u.default_base_price { c.default_base_price = v; }
        if let Some(v) = u.default_slope { c.default_slope = v; }
        if let Some(v) = u.default_fee_per_mille { c.default_fee_per_mille = v; }
        if let Some(v) = u.default_sell_fee_per_mille { c.default_sell_fee_per_mille = v; }
        if let Some(v) = u.post_expiration_grace { c.post_expiration_grace = v; }
        if let Some(v) = u.max_daily_markets { c.max_daily_markets = v; }
        if let Some(v) = u.creation_paused { c.creation_paused = v; }
        ConfigParams {
            relayer: c.relayer,
            treasury: c.treasury,
            creation_fee: c.creation_fee,
            default_base_price: c.default_base_price,
            default_slope: c.default_slope,
            default_fee_per_mille: c.default_fee_per_mille,
            default_sell_fee_per_mille: c.default_sell_fee_per_mille,
            post_expiration_grace: c.post_expiration_grace,
            max_daily_markets: c.max_daily_markets,
        }
        .validate()
    }

    /// Anyone: open a market with 2–10 options, paying the creation fee to the treasury. Then call `init_option`
    /// once per option (the app sends them right after, in the same or the next transaction).
    pub fn create_market(ctx: Context<CreateMarket>, name: String, option_names: Vec<String>, expiration_time: i64, market_type: u8) -> Result<()> {
        let fee = ctx.accounts.config.creation_fee;
        if fee > 0 {
            system_program::transfer(
                CpiContext::new(
                    ctx.accounts.system_program.to_account_info(),
                    system_program::Transfer { from: ctx.accounts.creator.to_account_info(), to: ctx.accounts.treasury.to_account_info() },
                ),
                fee,
            )?;
        }
        let creator = ctx.accounts.creator.key();
        open_market(&mut ctx.accounts.config, &mut ctx.accounts.market, ctx.bumps.market, creator, creator, name, option_names, expiration_time, market_type)
    }

    /// Relayer or admin: open a market with no creation fee. Its creator fees go to the treasury.
    pub fn create_relayer_market(ctx: Context<CreateRelayerMarket>, name: String, option_names: Vec<String>, expiration_time: i64, market_type: u8) -> Result<()> {
        let signer = ctx.accounts.signer.key();
        let cfg = &ctx.accounts.config;
        require!(signer == cfg.relayer || signer == cfg.admin, PfwaError::NotRelayer);
        let treasury = cfg.treasury;
        open_market(&mut ctx.accounts.config, &mut ctx.accounts.market, ctx.bumps.market, signer, treasury, name, option_names, expiration_time, market_type)
    }

    /// Anyone (whoever pays the rent): create the token mint for one option of a market.
    pub fn init_option(ctx: Context<InitOption>, index: u8) -> Result<()> {
        let m = &mut ctx.accounts.market;
        require!((index as usize) < m.option_count as usize, PfwaError::InvalidOption);
        m.options_ready |= 1 << index;
        emit!(OptionReady { market_id: m.id, option: index, mint: ctx.accounts.option_mint.key() });
        Ok(())
    }

    /// Buy exactly `shares` raw units (1 share = 1_000_000) of an option, paying at most `max_lamports` in total.
    pub fn buy(ctx: Context<Buy>, option: u8, shares: u64, max_lamports: u64) -> Result<()> {
        require!(shares > 0, PfwaError::ZeroAmount);
        do_buy(ctx, option, shares, max_lamports)
    }

    /// Spend at most `lamports` (fees included) on an option, for at least `min_shares`. Buys as many shares as fit;
    /// only what they cost is taken. Used by pay-from-any-chain, where the amount to spend is what arrived.
    pub fn buy_exact_in(ctx: Context<Buy>, option: u8, lamports: u64, min_shares: u64) -> Result<()> {
        let m = &ctx.accounts.market;
        let supply = ctx.accounts.option_mint.supply;
        let shares = curve::shares_for_lamports(m.base_price, m.slope, supply, lamports, m.fee_per_mille).ok_or(PfwaError::MathOverflow)?;
        require!(shares > 0, PfwaError::ZeroAmount);
        require!(shares >= min_shares, PfwaError::Slippage);
        do_buy(ctx, option, shares, lamports)
    }

    /// Sell `shares` raw units back to the curve for at least `min_lamports` after fees.
    pub fn sell(ctx: Context<Sell>, option: u8, shares: u64, min_lamports: u64) -> Result<()> {
        require!(shares > 0, PfwaError::ZeroAmount);
        let now = Clock::get()?.unix_timestamp;
        let grace = ctx.accounts.config.post_expiration_grace;
        trading_active(&ctx.accounts.market, grace, now)?;
        require!((option as usize) < ctx.accounts.market.option_count as usize, PfwaError::InvalidOption);

        let supply = ctx.accounts.option_mint.supply;
        let m = &ctx.accounts.market;
        let raw = curve::proceeds_from_sell(m.base_price, m.slope, supply, shares).ok_or(PfwaError::MathOverflow)?;
        require!(raw <= m.reserves[option as usize], PfwaError::ReserveTooLow);

        let (platform, creator, bonus, user) = if now < m.expiration_time {
            // Selling before expiration costs a penalty: half to the platform, half to the winners' pot.
            let penalty = curve::fee(raw, m.sell_fee_per_mille);
            let platform = penalty / 2;
            (platform, 0, penalty - platform, raw - penalty)
        } else {
            let c = curve::fee(raw, m.fee_per_mille);
            let p = curve::fee(raw, m.fee_per_mille);
            (p, c, 0, raw - c - p)
        };
        require!(user >= min_lamports, PfwaError::Slippage);

        token::burn(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.option_mint.to_account_info(),
                    from: ctx.accounts.seller_shares.to_account_info(),
                    authority: ctx.accounts.seller.to_account_info(),
                },
            ),
            shares,
        )?;

        let m = &mut ctx.accounts.market;
        m.reserves[option as usize] -= raw;
        m.bonus_pot = m.bonus_pot.checked_add(bonus).ok_or(PfwaError::MathOverflow)?;
        m.creator_fees_owed = m.creator_fees_owed.checked_add(creator).ok_or(PfwaError::MathOverflow)?;
        let market_id = m.id;
        let new_supply = supply - shares;
        let spot = curve::spot_price(m.base_price, m.slope, new_supply);

        let market_info = ctx.accounts.market.to_account_info();
        move_lamports(&market_info, &ctx.accounts.seller.to_account_info(), user)?;
        move_lamports(&market_info, &ctx.accounts.treasury.to_account_info(), platform)?;

        emit!(TokensSold { market_id, option, seller: ctx.accounts.seller.key(), lamports_raw: raw, lamports_to_seller: user, shares });
        emit!(PriceSnapshot { market_id, option, timestamp: now, spot_price: spot, supply: new_supply });
        Ok(())
    }

    /// Settle a market. Every option's reserve plus the bonus pot goes to the winning option's holders at a fixed
    /// price per share. Who can call it is the same as on Robinhood Chain: the market's creator, the admin, the relayer
    /// on the protocol's own markets, and the relayer or admin on any market once the grace period has passed.
    pub fn resolve(ctx: Context<Resolve>, winning_option: u8) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let cfg = &ctx.accounts.config;
        let m = &ctx.accounts.market;
        let s = ctx.accounts.signer.key();
        require!(!m.resolved, PfwaError::AlreadyResolved);
        require!((winning_option as usize) < m.option_count as usize, PfwaError::InvalidOption);
        let after_grace = now >= m.expiration_time.saturating_add(cfg.post_expiration_grace);
        let protocol_market = m.creator == cfg.relayer || m.creator == cfg.admin || m.creator == cfg.treasury;
        require!(
            s == m.creator || s == cfg.admin || (s == cfg.relayer && protocol_market) || ((s == cfg.relayer || s == cfg.admin) && after_grace),
            PfwaError::NotResolver
        );

        let total = m.reserves[..m.option_count as usize]
            .iter()
            .try_fold(m.bonus_pot, |acc, r| acc.checked_add(*r))
            .ok_or(PfwaError::MathOverflow)?;
        let winning_supply = ctx.accounts.winning_mint.supply;

        let m = &mut ctx.accounts.market;
        m.resolved = true;
        m.winning_option = winning_option;
        m.reserves = [0; MAX_OPTIONS];
        m.bonus_pot = 0;
        let market_id = m.id;
        if winning_supply > 0 {
            m.redemption_price = (total as u128) * curve::PRICE_SCALE / (winning_supply as u128);
            m.payout_pool = total;
        } else {
            // Nobody holds the winner, so nobody can claim: the pool goes to the treasury, as on Robinhood Chain.
            m.redemption_price = 0;
            m.payout_pool = 0;
            let market_info = ctx.accounts.market.to_account_info();
            move_lamports(&market_info, &ctx.accounts.treasury.to_account_info(), total)?;
        }
        let price = ctx.accounts.market.redemption_price;
        emit!(MarketResolved { market_id, winning_option, redemption_price: price, total_lamports: total, winning_supply });
        Ok(())
    }

    /// Burn all of the caller's winning shares for SOL at the market's fixed price.
    pub fn claim_winnings(ctx: Context<Claim>, option: u8) -> Result<()> {
        let m = &ctx.accounts.market;
        require!(m.resolved, PfwaError::NotResolved);
        require!(option == m.winning_option && m.redemption_price > 0, PfwaError::NotWinner);
        let amount = ctx.accounts.claimant_shares.amount;
        require!(amount > 0, PfwaError::ZeroAmount);
        let payout = u64::try_from((amount as u128) * m.redemption_price / curve::PRICE_SCALE).map_err(|_| PfwaError::MathOverflow)?;
        require!(payout <= m.payout_pool, PfwaError::ReserveTooLow);

        token::burn(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.option_mint.to_account_info(),
                    from: ctx.accounts.claimant_shares.to_account_info(),
                    authority: ctx.accounts.claimant.to_account_info(),
                },
            ),
            amount,
        )?;
        let m = &mut ctx.accounts.market;
        m.payout_pool -= payout;
        let market_id = m.id;
        let market_info = ctx.accounts.market.to_account_info();
        move_lamports(&market_info, &ctx.accounts.claimant.to_account_info(), payout)?;
        emit!(WinningsClaimed { market_id, option, claimant: ctx.accounts.claimant.key(), lamports: payout, shares: amount });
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

    /// Admin: pause or resume trading on a market.
    pub fn set_market_paused(ctx: Context<AdminMarket>, paused: bool) -> Result<()> {
        ctx.accounts.market.paused = paused;
        emit!(MarketPaused { market_id: ctx.accounts.market.id, paused });
        Ok(())
    }

    /// Creator or admin: lower a market's fee. It can never go up.
    pub fn set_market_fee(ctx: Context<SetMarketFee>, new_fee_per_mille: u16) -> Result<()> {
        let s = ctx.accounts.signer.key();
        let m = &mut ctx.accounts.market;
        require!(s == m.creator || s == ctx.accounts.config.admin, PfwaError::NotCreator);
        require!(new_fee_per_mille <= m.fee_per_mille, PfwaError::FeeCanOnlyGoDown);
        m.fee_per_mille = new_fee_per_mille;
        Ok(())
    }

    /// Admin: after the grace period, take the bonus pot of a market nobody resolved, to the treasury.
    pub fn claim_abandoned_bonus_pot(ctx: Context<AdminMarketTreasury>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let grace = ctx.accounts.config.post_expiration_grace;
        let m = &mut ctx.accounts.market;
        require!(now >= m.expiration_time.saturating_add(grace), PfwaError::GraceNotOver);
        require!(!m.resolved, PfwaError::AlreadyResolved);
        let amount = m.bonus_pot;
        require!(amount > 0, PfwaError::ZeroAmount);
        m.bonus_pot = 0;
        let market_info = ctx.accounts.market.to_account_info();
        move_lamports(&market_info, &ctx.accounts.treasury.to_account_info(), amount)?;
        Ok(())
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared logic
// ─────────────────────────────────────────────────────────────────────────────

#[allow(clippy::too_many_arguments)]
fn open_market(
    cfg: &mut Account<Config>,
    m: &mut Account<Market>,
    bump: u8,
    creator: Pubkey,
    fee_recipient: Pubkey,
    name: String,
    option_names: Vec<String>,
    expiration_time: i64,
    market_type: u8,
) -> Result<()> {
    require!(!cfg.creation_paused, PfwaError::CreationPaused);
    require!(option_names.len() >= 2 && option_names.len() <= MAX_OPTIONS, PfwaError::OptionCount);
    require!(!name.is_empty() && name.len() <= MAX_NAME_LEN, PfwaError::NameLength);
    for n in &option_names {
        require!(!n.is_empty() && n.len() <= MAX_OPTION_NAME_LEN, PfwaError::NameLength);
    }
    require!(market_type <= 2, PfwaError::InvalidMarketType);
    let now = Clock::get()?.unix_timestamp;
    require!(expiration_time > now, PfwaError::ExpiryInPast);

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
    m.market_type = market_type;
    m.name = name.clone();
    m.option_count = option_names.len() as u8;
    m.option_names = option_names.clone();
    m.options_ready = 0;
    m.expiration_time = expiration_time;
    m.resolved = false;
    m.winning_option = 0;
    m.paused = false;
    m.base_price = cfg.default_base_price;
    m.slope = cfg.default_slope;
    m.fee_per_mille = cfg.default_fee_per_mille;
    m.sell_fee_per_mille = cfg.default_sell_fee_per_mille;
    m.reserves = [0; MAX_OPTIONS];
    m.bonus_pot = 0;
    m.creator_fees_owed = 0;
    m.redemption_price = 0;
    m.payout_pool = 0;
    m.bump = bump;

    emit!(MarketCreated { market_id: id, market: m.key(), creator, name, option_names, expiration_time, market_type });
    Ok(())
}

fn trading_active(m: &Market, grace: i64, now: i64) -> Result<()> {
    require!(!m.paused, PfwaError::TradingPaused);
    require!(!m.resolved, PfwaError::AlreadyResolved);
    let before_expiry = now < m.expiration_time;
    let after_grace = now >= m.expiration_time.saturating_add(grace);
    require!(before_expiry || after_grace, PfwaError::GracePeriod);
    Ok(())
}

fn do_buy(ctx: Context<Buy>, option: u8, shares: u64, max_lamports: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    trading_active(&ctx.accounts.market, ctx.accounts.config.post_expiration_grace, now)?;
    require!((option as usize) < ctx.accounts.market.option_count as usize, PfwaError::InvalidOption);

    let supply = ctx.accounts.option_mint.supply;
    let m = &ctx.accounts.market;
    let raw = curve::cost_to_buy(m.base_price, m.slope, supply, shares).ok_or(PfwaError::MathOverflow)?;
    let fee = curve::fee(raw, m.fee_per_mille);
    let total = raw.checked_add(fee * 2).ok_or(PfwaError::MathOverflow)?;
    require!(total <= max_lamports, PfwaError::Slippage);

    // The curve cost and the creator's fee go to the market account; the platform fee to the treasury.
    let sys = ctx.accounts.system_program.to_account_info();
    system_program::transfer(
        CpiContext::new(sys.clone(), system_program::Transfer { from: ctx.accounts.buyer.to_account_info(), to: ctx.accounts.market.to_account_info() }),
        raw + fee,
    )?;
    if fee > 0 {
        system_program::transfer(
            CpiContext::new(sys, system_program::Transfer { from: ctx.accounts.buyer.to_account_info(), to: ctx.accounts.treasury.to_account_info() }),
            fee,
        )?;
    }

    let id_bytes = m.id.to_le_bytes();
    let bump = [m.bump];
    let seeds: &[&[u8]] = &[MARKET_SEED, &id_bytes, &bump];
    token::mint_to(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.to_account_info(),
            MintTo {
                mint: ctx.accounts.option_mint.to_account_info(),
                to: ctx.accounts.buyer_shares.to_account_info(),
                authority: ctx.accounts.market.to_account_info(),
            },
            &[seeds],
        ),
        shares,
    )?;

    let m = &mut ctx.accounts.market;
    m.reserves[option as usize] = m.reserves[option as usize].checked_add(raw).ok_or(PfwaError::MathOverflow)?;
    m.creator_fees_owed = m.creator_fees_owed.checked_add(fee).ok_or(PfwaError::MathOverflow)?;
    let new_supply = supply + shares;
    let spot = curve::spot_price(m.base_price, m.slope, new_supply);
    emit!(TokensBought { market_id: m.id, option, buyer: ctx.accounts.buyer.key(), lamports_raw: raw, fee_each: fee, shares });
    emit!(PriceSnapshot { market_id: m.id, option, timestamp: now, spot_price: spot, supply: new_supply });
    Ok(())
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
    pub relayer: Pubkey,
    pub treasury: Pubkey,
    /// Lamports to open a market.
    pub creation_fee: u64,
    /// Lamports per whole share for a new option's first share.
    pub default_base_price: u64,
    /// Lamports the price rises per whole share sold.
    pub default_slope: u64,
    /// Per side (creator and platform), per mille. 15 = 1.5% each.
    pub default_fee_per_mille: u16,
    /// Penalty on sells before expiration, per mille.
    pub default_sell_fee_per_mille: u16,
    /// Seconds after expiration with no trading, while the market is resolved.
    pub post_expiration_grace: i64,
    pub max_daily_markets: u32,
    pub creation_paused: bool,
    pub market_count: u64,
    pub current_day: i64,
    pub day_count: u32,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Market {
    pub id: u64,
    pub creator: Pubkey,
    /// Receives the creator fees: the creator, or the treasury on relayer markets.
    pub fee_recipient: Pubkey,
    /// 0 binary, 1 multi-option, 2 custom (labels only, as on Robinhood Chain).
    pub market_type: u8,
    #[max_len(MAX_NAME_LEN)]
    pub name: String,
    #[max_len(MAX_OPTIONS, MAX_OPTION_NAME_LEN)]
    pub option_names: Vec<String>,
    pub option_count: u8,
    /// Bit i is set once option i's mint exists.
    pub options_ready: u16,
    pub expiration_time: i64,
    pub resolved: bool,
    pub winning_option: u8,
    pub paused: bool,
    pub base_price: u64,
    pub slope: u64,
    pub fee_per_mille: u16,
    pub sell_fee_per_mille: u16,
    /// Lamports backing each option's curve.
    pub reserves: [u64; MAX_OPTIONS],
    /// Early-sell penalties for this market's winners.
    pub bonus_pot: u64,
    pub creator_fees_owed: u64,
    /// After resolution: lamports per raw winning share unit, × 1e12.
    pub redemption_price: u128,
    /// After resolution: lamports still owed to winning holders.
    pub payout_pool: u64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ConfigParams {
    pub relayer: Pubkey,
    pub treasury: Pubkey,
    pub creation_fee: u64,
    pub default_base_price: u64,
    pub default_slope: u64,
    pub default_fee_per_mille: u16,
    pub default_sell_fee_per_mille: u16,
    pub post_expiration_grace: i64,
    pub max_daily_markets: u32,
}

impl ConfigParams {
    fn validate(&self) -> Result<()> {
        require!(self.default_fee_per_mille <= MAX_FEE_PER_MILLE, PfwaError::FeeTooHigh);
        require!(self.default_sell_fee_per_mille <= MAX_SELL_FEE_PER_MILLE, PfwaError::FeeTooHigh);
        require!(self.default_base_price > 0 || self.default_slope > 0, PfwaError::BadCurve);
        require!(self.post_expiration_grace >= 0, PfwaError::BadCurve);
        require!(self.treasury != Pubkey::default() && self.relayer != Pubkey::default(), PfwaError::ZeroAddress);
        Ok(())
    }
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Default)]
pub struct ConfigUpdate {
    pub new_admin: Option<Pubkey>,
    pub relayer: Option<Pubkey>,
    pub treasury: Option<Pubkey>,
    pub creation_fee: Option<u64>,
    pub default_base_price: Option<u64>,
    pub default_slope: Option<u64>,
    pub default_fee_per_mille: Option<u16>,
    pub default_sell_fee_per_mille: Option<u16>,
    pub post_expiration_grace: Option<i64>,
    pub max_daily_markets: Option<u32>,
    pub creation_paused: Option<bool>,
}

// ─────────────────────────────────────────────────────────────────────────────
// Accounts
// ─────────────────────────────────────────────────────────────────────────────

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub admin: Signer<'info>,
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
    #[account(
        init,
        payer = creator,
        space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, &config.market_count.to_le_bytes()],
        bump
    )]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub creator: Signer<'info>,
    /// CHECK: receives the creation fee; must be the configured treasury.
    #[account(mut, address = config.treasury @ PfwaError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CreateRelayerMarket<'info> {
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = signer,
        space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, &config.market_count.to_le_bytes()],
        bump
    )]
    pub market: Account<'info, Market>,
    #[account(mut)]
    pub signer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(index: u8)]
pub struct InitOption<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(
        init,
        payer = payer,
        seeds = [OPTION_SEED, market.key().as_ref(), &[index]],
        bump,
        mint::decimals = SHARE_DECIMALS,
        mint::authority = market,
    )]
    pub option_mint: Account<'info, Mint>,
    #[account(mut)]
    pub payer: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(option: u8)]
pub struct Buy<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [OPTION_SEED, market.key().as_ref(), &[option]], bump)]
    pub option_mint: Account<'info, Mint>,
    #[account(mut)]
    pub buyer: Signer<'info>,
    #[account(
        init_if_needed,
        payer = buyer,
        associated_token::mint = option_mint,
        associated_token::authority = buyer,
    )]
    pub buyer_shares: Account<'info, TokenAccount>,
    /// CHECK: receives the platform fee; must be the configured treasury.
    #[account(mut, address = config.treasury @ PfwaError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(option: u8)]
pub struct Sell<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [OPTION_SEED, market.key().as_ref(), &[option]], bump)]
    pub option_mint: Account<'info, Mint>,
    #[account(mut)]
    pub seller: Signer<'info>,
    #[account(mut, token::mint = option_mint, token::authority = seller)]
    pub seller_shares: Account<'info, TokenAccount>,
    /// CHECK: receives the platform's share; must be the configured treasury.
    #[account(mut, address = config.treasury @ PfwaError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
#[instruction(winning_option: u8)]
pub struct Resolve<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(seeds = [OPTION_SEED, market.key().as_ref(), &[winning_option]], bump)]
    pub winning_mint: Account<'info, Mint>,
    pub signer: Signer<'info>,
    /// CHECK: receives the pool if nobody holds the winner; must be the configured treasury.
    #[account(mut, address = config.treasury @ PfwaError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
}

#[derive(Accounts)]
#[instruction(option: u8)]
pub struct Claim<'info> {
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    #[account(mut, seeds = [OPTION_SEED, market.key().as_ref(), &[option]], bump)]
    pub option_mint: Account<'info, Mint>,
    #[account(mut)]
    pub claimant: Signer<'info>,
    #[account(mut, token::mint = option_mint, token::authority = claimant)]
    pub claimant_shares: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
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
pub struct AdminMarket<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ PfwaError::NotAdmin)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct AdminMarketTreasury<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = admin @ PfwaError::NotAdmin)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    pub admin: Signer<'info>,
    /// CHECK: must be the configured treasury.
    #[account(mut, address = config.treasury @ PfwaError::WrongTreasury)]
    pub treasury: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SetMarketFee<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [MARKET_SEED, &market.id.to_le_bytes()], bump = market.bump)]
    pub market: Account<'info, Market>,
    pub signer: Signer<'info>,
}

// ─────────────────────────────────────────────────────────────────────────────
// Events (the indexer reads these, like the Solidity events)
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
}

#[event]
pub struct OptionReady {
    pub market_id: u64,
    pub option: u8,
    pub mint: Pubkey,
}

#[event]
pub struct TokensBought {
    pub market_id: u64,
    pub option: u8,
    pub buyer: Pubkey,
    /// Curve cost before fees.
    pub lamports_raw: u64,
    /// Creator fee, and the same again to the platform.
    pub fee_each: u64,
    pub shares: u64,
}

#[event]
pub struct TokensSold {
    pub market_id: u64,
    pub option: u8,
    pub seller: Pubkey,
    pub lamports_raw: u64,
    pub lamports_to_seller: u64,
    pub shares: u64,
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
pub struct MarketResolved {
    pub market_id: u64,
    pub winning_option: u8,
    pub redemption_price: u128,
    pub total_lamports: u64,
    pub winning_supply: u64,
}

#[event]
pub struct WinningsClaimed {
    pub market_id: u64,
    pub option: u8,
    pub claimant: Pubkey,
    pub lamports: u64,
    pub shares: u64,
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

#[error_code]
pub enum PfwaError {
    #[msg("Only the admin can do this")]
    NotAdmin,
    #[msg("Only the relayer or admin can do this")]
    NotRelayer,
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
    #[msg("Expiration is in the past")]
    ExpiryInPast,
    #[msg("Today's market limit is reached")]
    DailyLimit,
    #[msg("No such option")]
    InvalidOption,
    #[msg("Amount is zero")]
    ZeroAmount,
    #[msg("Trading is paused on this market")]
    TradingPaused,
    #[msg("Trading is closed while the market is being resolved")]
    GracePeriod,
    #[msg("Market is already resolved")]
    AlreadyResolved,
    #[msg("Market isn't resolved yet")]
    NotResolved,
    #[msg("This option didn't win")]
    NotWinner,
    #[msg("The price moved past your limit")]
    Slippage,
    #[msg("Not enough SOL in the market for this")]
    ReserveTooLow,
    #[msg("Fees can only be lowered")]
    FeeCanOnlyGoDown,
    #[msg("Fee is above the maximum")]
    FeeTooHigh,
    #[msg("Curve needs a base price or a slope")]
    BadCurve,
    #[msg("Address can't be empty")]
    ZeroAddress,
    #[msg("That isn't the treasury")]
    WrongTreasury,
    #[msg("The grace period isn't over")]
    GraceNotOver,
    #[msg("Number too large")]
    MathOverflow,
}
