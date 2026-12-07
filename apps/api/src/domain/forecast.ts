/**
 * Demand forecast — what the system BELIEVES (docs/DESIGN.md §4.1):
 *
 *   F = base × weekday[dow] × priceFactor × trend × footfall
 *   priceFactor = (price / refPrice) ^ (−elasticity)
 *
 * `weekday` and `trend` are learned (adaptation_params); everything else is known.
 */

export interface ForecastFactors {
  base: number;
  weekday: number;
  price: number;
  trend: number;
  footfall: number;
}

/** Constant-elasticity price response: at refPrice → 1.0; 10% dearer with e=1.2 → ≈0.89. */
export function priceFactor(price: number, refPrice: number, elasticity: number): number {
  if (price <= 0) return 1;
  return Math.pow(price / refPrice, -elasticity);
}

export function forecastFromFactors(f: ForecastFactors): number {
  return f.base * f.weekday * f.price * f.trend * f.footfall;
}

export interface ForecastInput {
  baseDemand: number;
  refPrice: number;
  elasticity: number;
  price: number;
  footfall: number;
  weekdayFactor: number;
  trend: number;
}

export function computeForecast(input: ForecastInput): { value: number; factors: ForecastFactors } {
  const factors: ForecastFactors = {
    base: input.baseDemand,
    weekday: input.weekdayFactor,
    price: round(priceFactor(input.price, input.refPrice, input.elasticity), 4),
    trend: input.trend,
    footfall: input.footfall,
  };
  return { value: round(forecastFromFactors(factors), 2), factors };
}

/**
 * Order-up-to rule used by both the manual "suggested qty" hint and auto-reorder (§5.2):
 *   target = ceil(F × safety);  order = max(0, target − onHand)
 */
export function suggestedOrder(forecast: number, safety: number, onHand: number): number {
  const target = Math.ceil(forecast * safety);
  return Math.max(0, target - onHand);
}

export function round(x: number, digits: number): number {
  const k = Math.pow(10, digits);
  return Math.round(x * k) / k;
}
