import { adaptAfterDay, CurrentWeights, DayObservation, DEFAULT_RULES } from './adaptation';

const base: DayObservation = { day: 5, dow: 4, productName: 'Молоко', forecast: 10, sold: 10, available: 20, expired: 0, price: 89 };
const w: CurrentWeights = { trend: 1, weekday: 1, safety: 1.2, markup: 1.5 };
const run = (o: Partial<DayObservation>, weights: Partial<CurrentWeights> = {}, autoPricing = false) =>
  adaptAfterDay({ ...base, ...o }, { ...w, ...weights }, DEFAULT_RULES, { autoPricing });
const change = (res: ReturnType<typeof run>, group: string) => res.changes.find((c) => c.group === group);

describe('adaptAfterDay — demand weights (§5.1)', () => {
  it('does nothing inside the ±5% dead-band', () => {
    const res = run({ sold: 10 });
    expect(res.changes).toHaveLength(0);
    expect(res.evidence.skipped).toMatch(/мёртвой зоны/);
  });

  it('raises trend and the weekday factor when sales beat the forecast: w += lr × r', () => {
    const res = run({ sold: 14 }); // r = (14 − 10) / 10 = 0.4
    expect(res.evidence.error).toBeCloseTo(0.4);
    expect(change(res, 'TREND')!.newValue).toBeCloseTo(1 + 0.1 * 0.4); // 1.04
    expect(change(res, 'WEEKDAY')!.newValue).toBeCloseTo(1 + 0.25 * 0.4); // 1.10
    expect(change(res, 'WEEKDAY')!.message).toContain('«Пт»');
  });

  it('lowers weights when sales fall short', () => {
    const res = run({ sold: 7 }); // r = −0.3
    expect(change(res, 'TREND')!.newValue).toBeCloseTo(0.97);
    expect(change(res, 'WEEKDAY')!.newValue).toBeCloseTo(0.925);
  });

  it('clamps the relative error to ±50% so one freak day cannot wreck the model', () => {
    const res = run({ sold: 40, available: 50 }); // raw r = 3.0
    expect(res.evidence.error).toBe(0.5);
    expect(change(res, 'TREND')!.newValue).toBeCloseTo(1.05);
  });

  it('keeps weights inside their bounds [0.5, 2.0]', () => {
    const res = run({ sold: 15 }, { trend: 1.99, weekday: 1.95 });
    expect(change(res, 'TREND')!.newValue).toBe(2);
    expect(change(res, 'WEEKDAY')!.newValue).toBe(2);
  });

  it('treats a stockout as censored data: demand ≥ sold × 1.15', () => {
    const res = run({ sold: 12, available: 12 }); // A = 13.8, r = 0.38
    expect(res.evidence.stockout).toBe(true);
    expect(res.evidence.observedDemand).toBeCloseTo(13.8);
    expect(change(res, 'WEEKDAY')!.rule).toBe('stockout');
    expect(change(res, 'WEEKDAY')!.newValue).toBeCloseTo(1 + 0.25 * 0.38);
  });

  it('never LOWERS the forecast on a stockout (we understocked, demand unknown)', () => {
    const res = run({ sold: 6, available: 6 }); // A = max(6.9, 10) = 10 → r = 0
    expect(change(res, 'TREND')).toBeUndefined();
    expect(change(res, 'WEEKDAY')).toBeUndefined();
  });

  it('skips demand learning when nothing was on the shelf', () => {
    const res = run({ sold: 0, available: 0 });
    expect(res.changes).toHaveLength(0);
    expect(res.evidence.skipped).toMatch(/нет товара/);
  });
});

describe('adaptAfterDay — safety factor (§5.2)', () => {
  it('increases safety stock after a stockout', () => {
    expect(change(run({ sold: 20, available: 20 }), 'SAFETY')!.newValue).toBeCloseTo(1.25);
  });

  it('decreases safety stock after spoilage', () => {
    const c = change(run({ sold: 10, expired: 3 }), 'SAFETY')!;
    expect(c.newValue).toBeCloseTo(1.15);
    expect(c.rule).toBe('expiry');
  });

  it('does not change when both signals cancel out, or at the bound', () => {
    expect(change(run({ sold: 20, available: 20, expired: 2 }), 'SAFETY')).toBeUndefined();
    expect(change(run({ expired: 2 }, { safety: 1.0 }), 'SAFETY')).toBeUndefined();
  });
});

describe('adaptAfterDay — markup (§5.3)', () => {
  it('is learned only while auto-pricing is on', () => {
    expect(change(run({ sold: 20, available: 20 }), 'MARKUP')).toBeUndefined();
    expect(change(run({ sold: 20, available: 20 }, {}, true), 'MARKUP')!.newValue).toBeCloseTo(1.55);
  });

  it('discounts on low sell-through', () => {
    const c = change(run({ sold: 4, available: 20 }, {}, true), 'MARKUP')!;
    expect(c.newValue).toBeCloseTo(1.45);
    expect(c.rule).toBe('low_sell_through');
  });
});
