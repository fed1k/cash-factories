import { DEFAULT_RULES, initialMarkup, PARAM_BOUNDS } from './adaptation';
import { productsForStage } from './catalog';
import { EngineState, PARAM_KEYS, runDay, Weights } from './engine';
import { MARKET } from './market';

function newState(opts: { autoReorder: boolean; seed?: number }): EngineState {
  const products = productsForStage('KIOSK');
  const weights = (refPrice: number, unitCost: number): Weights => {
    const w = {} as Weights;
    for (const k of PARAM_KEYS) w[k] = k === 'SAFETY' ? PARAM_BOUNDS.SAFETY.initial : k === 'MARKUP' ? initialMarkup(refPrice, unitCost) : 1;
    return w;
  };
  return {
    seed: opts.seed ?? 42,
    day: 1,
    cash: 3000,
    autoReorder: opts.autoReorder,
    autoPricing: false,
    rules: DEFAULT_RULES,
    products: Object.fromEntries(products.map((p) => [p.id, p])),
    locations: [
      {
        id: 'L1',
        name: 'Ларёк',
        footfall: 1,
        rentPerDay: 400,
        salaryPerDay: 0,
        prices: Object.fromEntries(products.map((p) => [p.id, p.refPrice])),
        stock: {},
        weights: Object.fromEntries(products.map((p) => [p.id, weights(p.refPrice, p.unitCost)])),
      },
    ],
  };
}

function play(state: EngineState, days: number) {
  const outputs = [];
  for (let i = 0; i < days; i++) {
    const out = runDay(state);
    outputs.push(out);
    state = { ...state, day: state.day + 1, cash: out.cashAfter, locations: out.locations };
  }
  return { state, outputs };
}

describe('runDay engine', () => {
  it('is fully deterministic for a given seed', () => {
    const a = play(newState({ autoReorder: true }), 10);
    const b = play(newState({ autoReorder: true }), 10);
    expect(a.state).toEqual(b.state);
  });

  it('does not mutate its input', () => {
    const s = newState({ autoReorder: true });
    const snapshot = JSON.stringify(s);
    runDay(s);
    expect(JSON.stringify(s)).toBe(snapshot);
  });

  it('keeps the books balanced: cash change == sum of ledger amounts', () => {
    const { outputs } = play(newState({ autoReorder: true }), 14);
    for (const out of outputs) {
      const sum = out.ledger.reduce((s, e) => s + e.amount, 0);
      expect(out.cashAfter - out.cashBefore).toBe(sum);
    }
  });

  it('with no stock: no sales, rent still paid, no demand learning', () => {
    const out = runDay(newState({ autoReorder: false }));
    expect(out.records.every((r) => r.sold === 0)).toBe(true);
    expect(out.cashAfter).toBe(3000 - 400);
    expect(out.paramChanges).toHaveLength(0);
  });

  it('auto-reorder keeps rent in reserve and scales orders down when cash is short', () => {
    const s = { ...newState({ autoReorder: true }), cash: 600 }; // rent is 400 → only 200 ₽ to spend
    const out = runDay(s);
    const spent = -out.ledger.filter((e) => e.type === 'PURCHASE').reduce((t, e) => t + e.amount, 0);
    expect(spent).toBeLessThanOrEqual(200);
    expect(out.notices.some((n) => n.includes('урезан'))).toBe(true);
    expect(out.bankrupt).toBe(false);
  });

  it('logs every weight change with evidence and a message', () => {
    const { outputs } = play(newState({ autoReorder: true }), 7);
    const changes = outputs.flatMap((o) => o.paramChanges);
    expect(changes.length).toBeGreaterThan(0);
    for (const c of changes) {
      expect(c.oldValue).not.toBe(c.newValue);
      expect(c.message.length).toBeGreaterThan(10);
      expect(c.evidence.day).toBeGreaterThan(0);
    }
  });

  it('LEARNS: forecast error falls and milk Friday factor moves toward the hidden 1.4', () => {
    const { state, outputs } = play(newState({ autoReorder: true }), 35);
    const mape = (week: number) => {
      const recs = outputs.slice(week * 7, week * 7 + 7).flatMap((o) => o.records);
      return recs.reduce((s, r) => s + Math.abs(r.forecast - r.trueDemand) / Math.max(1, r.trueDemand), 0) / recs.length;
    };
    expect(mape(4)).toBeLessThan(mape(0));

    const milk = state.locations[0].weights.MILK;
    const friday = milk.WEEKDAY_4 * milk.TREND;
    const sunday = milk.WEEKDAY_6 * milk.TREND;
    expect(Math.abs(friday - MARKET.MILK.weekday[4])).toBeLessThan(Math.abs(1 - MARKET.MILK.weekday[4]));
    expect(friday).toBeGreaterThan(sunday);

    // Chips have a +2%/day hidden trend → learned trend must have grown
    expect(state.locations[0].weights.CHIPS.TREND).toBeGreaterThan(1.15);
  });
});
