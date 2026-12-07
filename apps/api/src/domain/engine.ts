/**
 * The "run one day" pipeline as a PURE function (docs/DESIGN.md §3.4).
 *
 *   state in  →  runDay()  →  everything that happened (records, ledger, weight changes, new stock)
 *
 * GameService loads the state from Postgres, calls runDay() and writes the output back in one
 * transaction. Keeping the logic pure means the whole game loop can be unit-tested and simulated
 * in memory (see scripts/simulate.ts and engine.spec.ts).
 */
import { dowOf, WEEKDAY_SHORT } from './catalog';
import { adaptAfterDay, AdaptationRules, Evidence, ParamGroup } from './adaptation';
import { computeForecast, ForecastFactors, suggestedOrder } from './forecast';
import { Batch, expiresOnDay, simulateProductDay } from './simulation';

export type ParamKey =
  | 'TREND'
  | 'WEEKDAY_0'
  | 'WEEKDAY_1'
  | 'WEEKDAY_2'
  | 'WEEKDAY_3'
  | 'WEEKDAY_4'
  | 'WEEKDAY_5'
  | 'WEEKDAY_6'
  | 'SAFETY'
  | 'MARKUP';

export const PARAM_KEYS: ParamKey[] = ['TREND', 'WEEKDAY_0', 'WEEKDAY_1', 'WEEKDAY_2', 'WEEKDAY_3', 'WEEKDAY_4', 'WEEKDAY_5', 'WEEKDAY_6', 'SAFETY', 'MARKUP'];

export function weekdayKey(dow: number): ParamKey {
  return `WEEKDAY_${dow}` as ParamKey;
}

export function groupOf(key: ParamKey): ParamGroup {
  return key.startsWith('WEEKDAY') ? 'WEEKDAY' : (key as ParamGroup);
}

export type Weights = Record<ParamKey, number>;

export interface EngineProduct {
  id: string;
  name: string;
  unitCost: number;
  refPrice: number;
  baseDemand: number;
  shelfLifeDays: number;
  elasticity: number;
}

export interface EngineLocation {
  id: string;
  name: string;
  footfall: number;
  rentPerDay: number;
  salaryPerDay: number;
  /** productId → shelf price */
  prices: Record<string, number>;
  /** productId → stock batches */
  stock: Record<string, Batch[]>;
  /** productId → learned weights */
  weights: Record<string, Weights>;
}

export interface EngineState {
  seed: number;
  day: number;
  cash: number;
  autoReorder: boolean;
  autoPricing: boolean;
  rules: AdaptationRules;
  products: Record<string, EngineProduct>;
  locations: EngineLocation[];
}

export interface SalesRecordOut {
  locationId: string;
  productId: string;
  day: number;
  price: number;
  forecast: number;
  forecastBreakdown: ForecastFactors;
  available: number;
  sold: number;
  trueDemand: number;
  stockout: boolean;
  expired: number;
  revenue: number;
  cogs: number;
}

export type LedgerTypeOut = 'PURCHASE' | 'SALE' | 'RENT' | 'SALARY' | 'WRITEOFF';

export interface LedgerOut {
  locationId: string;
  day: number;
  type: LedgerTypeOut;
  amount: number;
  costValue?: number;
  productId?: string;
  qty?: number;
  memo: string;
}

export interface ParamChangeOut {
  locationId: string;
  productId: string;
  key: ParamKey;
  oldValue: number;
  newValue: number;
  rule: string;
  message: string;
  evidence: Evidence;
}

export interface DayOutput {
  day: number;
  cashBefore: number;
  cashAfter: number;
  bankrupt: boolean;
  records: SalesRecordOut[];
  ledger: LedgerOut[];
  paramChanges: ParamChangeOut[];
  priceChanges: Array<{ locationId: string; productId: string; oldPrice: number; newPrice: number }>;
  /** Final state after the day: what GameService persists. */
  locations: EngineLocation[];
  notices: string[];
}

/** Forecast for a product at a location on a given day with the current weights and price. */
export function forecastFor(state: Pick<EngineState, 'products'>, loc: EngineLocation, productId: string, day: number) {
  const p = state.products[productId];
  const w = loc.weights[productId];
  return computeForecast({
    baseDemand: p.baseDemand,
    refPrice: p.refPrice,
    elasticity: p.elasticity,
    price: loc.prices[productId],
    footfall: loc.footfall,
    weekdayFactor: w[weekdayKey(dowOf(day))],
    trend: w.TREND,
  });
}

const onHand = (batches: Batch[] | undefined) => (batches ?? []).reduce((s, b) => s + b.qty, 0);

function cloneLocation(l: EngineLocation): EngineLocation {
  return {
    ...l,
    prices: { ...l.prices },
    stock: Object.fromEntries(Object.entries(l.stock).map(([k, v]) => [k, v.map((b) => ({ ...b }))])),
    weights: Object.fromEntries(Object.entries(l.weights).map(([k, v]) => [k, { ...v }])),
  };
}

export function runDay(input: EngineState): DayOutput {
  const day = input.day;
  const dow = dowOf(day);
  const locations = input.locations.map(cloneLocation);
  const records: SalesRecordOut[] = [];
  const ledger: LedgerOut[] = [];
  const paramChanges: ParamChangeOut[] = [];
  const priceChanges: DayOutput['priceChanges'] = [];
  const notices: string[] = [];
  let cash = input.cash;

  // 1. Auto-pricing: price = round(unitCost × markup)
  if (input.autoPricing) {
    for (const loc of locations) {
      for (const productId of Object.keys(loc.prices)) {
        const p = input.products[productId];
        const newPrice = Math.max(1, Math.round(p.unitCost * loc.weights[productId].MARKUP));
        if (newPrice !== loc.prices[productId]) {
          priceChanges.push({ locationId: loc.id, productId, oldPrice: loc.prices[productId], newPrice });
          loc.prices[productId] = newPrice;
        }
      }
    }
    if (priceChanges.length) notices.push(`Автоцены: изменено цен — ${priceChanges.length}.`);
  }

  // 2. Auto-reorder: order up to ceil(F × safety); scaled down proportionally if cash is short.
  //    Today's rent and salary are kept in reserve so automation never bankrupts the shop by itself.
  if (input.autoReorder) {
    const fixedToday = locations.reduce((s, l) => s + l.rentPerDay + l.salaryPerDay, 0);
    const budget = Math.max(0, cash - fixedToday);
    const orders: Array<{ loc: EngineLocation; productId: string; qty: number }> = [];
    for (const loc of locations) {
      for (const productId of Object.keys(loc.prices)) {
        const f = forecastFor(input, loc, productId, day).value;
        const qty = suggestedOrder(f, loc.weights[productId].SAFETY, onHand(loc.stock[productId]));
        if (qty > 0) orders.push({ loc, productId, qty });
      }
    }
    const total = orders.reduce((s, o) => s + o.qty * input.products[o.productId].unitCost, 0);
    const scale = total > budget ? budget / total : 1;
    if (scale < 1) notices.push(`Автозаказ урезан до ${Math.round(scale * 100)}%: нужно ${total} ₽, а свободно ${budget} ₽ (${fixedToday} ₽ отложено на аренду и зарплату).`);
    let bought = 0;
    for (const o of orders) {
      const p = input.products[o.productId];
      const qty = Math.floor(o.qty * scale);
      if (qty <= 0) continue;
      const cost = qty * p.unitCost;
      cash -= cost;
      bought += cost;
      (o.loc.stock[o.productId] ??= []).push({ qty, unitCost: p.unitCost, receivedDay: day, expiresOnDay: expiresOnDay(day, p.shelfLifeDays) });
      ledger.push({ locationId: o.loc.id, day, type: 'PURCHASE', amount: -cost, productId: o.productId, qty, memo: `Автозаказ: ${p.name} × ${qty}` });
    }
    if (bought > 0) notices.push(`Автозаказ закупил товара на ${bought} ₽.`);
  }

  // 3–7. Per product: freeze forecast → true demand → sell FEFO → expire
  for (const loc of locations) {
    for (const productId of Object.keys(loc.prices)) {
      const p = input.products[productId];
      const price = loc.prices[productId];
      const fc = forecastFor(input, loc, productId, day); // frozen BEFORE the outcome is known
      const res = simulateProductDay(
        { seed: input.seed, day, locationId: loc.id, productId, baseDemand: p.baseDemand, refPrice: p.refPrice, elasticity: p.elasticity, price, footfall: loc.footfall },
        loc.stock[productId] ?? [],
      );
      loc.stock[productId] = res.remaining;
      cash += res.revenue;

      records.push({
        locationId: loc.id,
        productId,
        day,
        price,
        forecast: fc.value,
        forecastBreakdown: fc.factors,
        available: res.available,
        sold: res.sold,
        trueDemand: res.demand,
        stockout: res.stockout,
        expired: res.expired,
        revenue: res.revenue,
        cogs: res.cogs,
      });
      if (res.sold > 0) {
        ledger.push({ locationId: loc.id, day, type: 'SALE', amount: res.revenue, productId, qty: res.sold, memo: `Продажа: ${p.name} × ${res.sold} по ${price} ₽` });
      }
      if (res.expired > 0) {
        ledger.push({ locationId: loc.id, day, type: 'WRITEOFF', amount: 0, costValue: res.expiredCost, productId, qty: res.expired, memo: `Списание просрочки: ${p.name} × ${res.expired} (себестоимость ${res.expiredCost} ₽)` });
      }

      // 8. Adaptation from observable data only (not res.demand!)
      const w = loc.weights[productId];
      const wk = weekdayKey(dow);
      const result = adaptAfterDay(
        { day, dow, productName: p.name, forecast: fc.value, sold: res.sold, available: res.available, expired: res.expired, price },
        { trend: w.TREND, weekday: w[wk], safety: w.SAFETY, markup: w.MARKUP },
        input.rules,
        { autoPricing: input.autoPricing },
      );
      for (const c of result.changes) {
        const key: ParamKey = c.group === 'WEEKDAY' ? wk : c.group;
        w[key] = c.newValue;
        paramChanges.push({ locationId: loc.id, productId, key, oldValue: c.oldValue, newValue: c.newValue, rule: c.rule, message: c.message, evidence: result.evidence });
      }
    }

    // 6. Fixed costs
    if (loc.rentPerDay > 0) {
      cash -= loc.rentPerDay;
      ledger.push({ locationId: loc.id, day, type: 'RENT', amount: -loc.rentPerDay, memo: `Аренда: ${loc.name}` });
    }
    if (loc.salaryPerDay > 0) {
      cash -= loc.salaryPerDay;
      ledger.push({ locationId: loc.id, day, type: 'SALARY', amount: -loc.salaryPerDay, memo: `Зарплата персонала: ${loc.name}` });
    }
  }

  const stockouts = records.filter((r) => r.stockout).length;
  if (stockouts) notices.push(`Распродано полностью: ${stockouts} поз. — часть покупателей ушла без покупки.`);
  if (paramChanges.length) notices.push(`Модель спроса скорректировала ${paramChanges.length} параметр(ов) (${WEEKDAY_SHORT[dow]}).`);

  const bankrupt = cash < 0;
  if (bankrupt) notices.push('Касса ушла в минус — банкротство. Начните новую игру.');

  return { day, cashBefore: input.cash, cashAfter: cash, bankrupt, records, ledger, paramChanges, priceChanges, locations, notices };
}
