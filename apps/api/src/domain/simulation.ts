/**
 * Sales simulation for one product at one location on one day (docs/DESIGN.md §3.4, §4.2).
 * Pure functions — no DB — so they are easy to unit-test.
 */
import { dowOf } from './catalog';
import { priceFactor } from './forecast';
import { MARKET } from './market';
import { rngFor } from './rng';

export interface Batch {
  id?: string;
  qty: number;
  unitCost: number;
  receivedDay: number;
  expiresOnDay: number;
}

export interface DemandInput {
  seed: number;
  day: number;
  locationId: string;
  productId: string;
  baseDemand: number;
  refPrice: number;
  elasticity: number;
  price: number;
  footfall: number;
}

/** Noise band: actual demand is the market mean × Uniform(0.85, 1.15). */
export const NOISE = 0.15;

/** Mean demand of the hidden market (before noise). */
export function marketMean(input: Omit<DemandInput, 'seed' | 'locationId'>): number {
  const truth = MARKET[input.productId];
  if (!truth) throw new Error(`No market truth for product ${input.productId}`);
  return (
    input.baseDemand *
    truth.weekday[dowOf(input.day)] *
    priceFactor(input.price, input.refPrice, input.elasticity) *
    truth.trend(input.day) *
    truth.event(input.day) *
    input.footfall
  );
}

/**
 *   D = max(0, round(mean × N)),  N ~ Uniform(0.85, 1.15)
 * The RNG is seeded by (game seed, day, location, product) → fully deterministic.
 */
export function trueDemand(input: DemandInput): number {
  const rng = rngFor(input.seed, input.day, input.locationId, input.productId);
  const noise = 1 - NOISE + 2 * NOISE * rng();
  return Math.max(0, Math.round(marketMean(input) * noise));
}

/**
 * Sell `demand` units, oldest-expiry first (FEFO — what real shops do with perishables).
 * Returns how many were sold, their cost (COGS) and the remaining batches.
 */
export function sellFefo(batches: Batch[], demand: number): { sold: number; cogs: number; remaining: Batch[] } {
  const sorted = [...batches].sort((a, b) => a.expiresOnDay - b.expiresOnDay || a.receivedDay - b.receivedDay);
  let left = demand;
  let cogs = 0;
  const remaining: Batch[] = [];
  for (const b of sorted) {
    const take = Math.min(b.qty, left);
    left -= take;
    cogs += take * b.unitCost;
    if (b.qty - take > 0) remaining.push({ ...b, qty: b.qty - take });
  }
  return { sold: demand - left, cogs, remaining };
}

/** End of day: batches whose last sale day is today (or earlier) are written off. */
export function expireBatches(batches: Batch[], day: number): { expiredQty: number; expiredCost: number; remaining: Batch[] } {
  let expiredQty = 0;
  let expiredCost = 0;
  const remaining: Batch[] = [];
  for (const b of batches) {
    if (b.expiresOnDay <= day) {
      expiredQty += b.qty;
      expiredCost += b.qty * b.unitCost;
    } else {
      remaining.push(b);
    }
  }
  return { expiredQty, expiredCost, remaining };
}

export interface ProductDayResult {
  demand: number;
  available: number;
  sold: number;
  /** Observable stockout: we had stock and sold all of it (so true demand ≥ sold). */
  stockout: boolean;
  revenue: number;
  cogs: number;
  expired: number;
  expiredCost: number;
  remaining: Batch[];
}

/** One product, one location, one day: demand → sell FEFO → expire. */
export function simulateProductDay(input: DemandInput, batches: Batch[]): ProductDayResult {
  const available = batches.reduce((s, b) => s + b.qty, 0);
  const demand = trueDemand(input);
  const sale = sellFefo(batches, demand);
  const exp = expireBatches(sale.remaining, input.day);
  return {
    demand,
    available,
    sold: sale.sold,
    stockout: available > 0 && sale.sold === available,
    revenue: sale.sold * input.price,
    cogs: sale.cogs,
    expired: exp.expiredQty,
    expiredCost: exp.expiredCost,
    remaining: exp.remaining,
  };
}

/** A batch bought on `day` can be sold through day + shelfLife − 1. */
export function expiresOnDay(day: number, shelfLifeDays: number): number {
  return day + shelfLifeDays - 1;
}
