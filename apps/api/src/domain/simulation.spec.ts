import { expireBatches, marketMean, sellFefo, simulateProductDay, trueDemand, DemandInput } from './simulation';
import { priceFactor, suggestedOrder, computeForecast } from './forecast';
import { dowOf } from './catalog';

const input: DemandInput = { seed: 42, day: 5, locationId: 'L1', productId: 'MILK', baseDemand: 12, refPrice: 89, elasticity: 1.2, price: 89, footfall: 1 };

describe('sales simulation', () => {
  it('is deterministic for the same seed/day/location/product', () => {
    expect(trueDemand(input)).toBe(trueDemand({ ...input }));
    const days = [1, 2, 3, 4, 5, 6, 7].map((day) => trueDemand({ ...input, day }));
    expect(days).toEqual([1, 2, 3, 4, 5, 6, 7].map((day) => trueDemand({ ...input, day })));
  });

  it('keeps demand within the ±15% noise band around the market mean', () => {
    for (let day = 1; day <= 60; day++) {
      const mean = marketMean({ ...input, day });
      const d = trueDemand({ ...input, day });
      expect(d).toBeGreaterThanOrEqual(Math.floor(mean * 0.85) - 1);
      expect(d).toBeLessThanOrEqual(Math.ceil(mean * 1.15) + 1);
    }
  });

  it('day 1 is Monday; milk sells more on Friday than on Sunday (hidden pattern)', () => {
    expect(dowOf(1)).toBe(0);
    expect(dowOf(5)).toBe(4);
    expect(marketMean({ ...input, day: 5 })).toBeGreaterThan(marketMean({ ...input, day: 7 }));
  });

  it('higher price → lower demand (elasticity)', () => {
    expect(priceFactor(89, 89, 1.2)).toBe(1);
    expect(priceFactor(98, 89, 1.2)).toBeCloseTo(0.891, 2);
    expect(marketMean({ ...input, price: 120 })).toBeLessThan(marketMean(input));
  });

  it('sells oldest-expiry first (FEFO) and computes COGS', () => {
    const res = sellFefo(
      [
        { qty: 5, unitCost: 60, receivedDay: 3, expiresOnDay: 5 },
        { qty: 5, unitCost: 50, receivedDay: 2, expiresOnDay: 4 },
      ],
      7,
    );
    expect(res.sold).toBe(7);
    expect(res.cogs).toBe(5 * 50 + 2 * 60);
    expect(res.remaining).toEqual([{ qty: 3, unitCost: 60, receivedDay: 3, expiresOnDay: 5 }]);
  });

  it('cannot sell more than is available', () => {
    expect(sellFefo([{ qty: 3, unitCost: 10, receivedDay: 1, expiresOnDay: 9 }], 10).sold).toBe(3);
  });

  it('writes off batches whose last sale day has passed', () => {
    const res = expireBatches(
      [
        { qty: 4, unitCost: 30, receivedDay: 1, expiresOnDay: 2 },
        { qty: 2, unitCost: 30, receivedDay: 2, expiresOnDay: 3 },
      ],
      2,
    );
    expect(res.expiredQty).toBe(4);
    expect(res.expiredCost).toBe(120);
    expect(res.remaining).toHaveLength(1);
  });

  it('flags an observable stockout when everything on the shelf sold', () => {
    const r = simulateProductDay({ ...input, day: 5 }, [{ qty: 1, unitCost: 60, receivedDay: 5, expiresOnDay: 7 }]);
    expect(r.sold).toBe(1);
    expect(r.stockout).toBe(true);
    expect(r.revenue).toBe(89);
  });
});

describe('forecast', () => {
  it('is the product of its factors and exposes the breakdown', () => {
    const f = computeForecast({ baseDemand: 12, refPrice: 89, elasticity: 1.2, price: 89, footfall: 1.5, weekdayFactor: 1.2, trend: 1.1 });
    expect(f.value).toBeCloseTo(12 * 1.2 * 1 * 1.1 * 1.5, 2);
    expect(f.factors).toEqual({ base: 12, weekday: 1.2, price: 1, trend: 1.1, footfall: 1.5 });
  });

  it('suggests ordering up to ceil(F × safety) minus stock on hand', () => {
    expect(suggestedOrder(10, 1.2, 0)).toBe(12);
    expect(suggestedOrder(10, 1.2, 5)).toBe(7);
    expect(suggestedOrder(10, 1.2, 20)).toBe(0);
  });
});
