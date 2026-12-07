/**
 * AdaptationService with an in-memory fake of the Prisma client: checks the "why" explanations
 * (grouping, reset cut-off) and manual overrides (clamping + logging) without a database.
 * The learning rules themselves are covered in src/domain/adaptation.spec.ts.
 */
import { AdaptationService } from './adaptation.service';

let seq = 0;
const ev = (o: Partial<any>) => ({
  id: `e${++seq}`,
  gameId: 'G',
  day: 1,
  locationId: 'L1',
  productId: 'MILK',
  key: 'WEEKDAY_4',
  oldValue: 1,
  newValue: 1.1,
  source: 'SALES',
  rule: 'stockout',
  evidence: { day: 1, forecast: 10, sold: 12, available: 12, stockout: true, expired: 0 },
  message: 'msg',
  createdAt: new Date(2026, 0, 1, 0, 0, seq),
  ...o,
});

function fakePrisma(events: any[], params: any[] = []) {
  const created: any[] = [];
  const prisma: any = {
    adaptationEvent: {
      findMany: async () => events,
      create: async ({ data }: any) => created.push(data),
    },
    product: { findMany: async () => [{ id: 'MILK', name: 'Молоко', sortOrder: 1 }], findUnique: async () => ({ id: 'MILK', name: 'Молоко' }) },
    location: { findMany: async () => [{ id: 'L1', name: 'Ларёк', sortOrder: 0 }] },
    game: { findUnique: async () => ({ id: 'G', day: 10 }) },
    adaptationParam: {
      findFirst: async ({ where }: any) => params.find((p) => p.id === where.id),
      update: async ({ where, data }: any) => Object.assign(params.find((p) => p.id === where.id), data),
    },
  };
  prisma.$transaction = async (fn: any) => fn(prisma);
  return { prisma, created };
}

describe('AdaptationService.explanations', () => {
  it('summarises the net change of a weight and the days that caused it', async () => {
    const { prisma } = fakePrisma([
      ev({ day: 5, oldValue: 1, newValue: 1.1 }),
      ev({ day: 12, oldValue: 1.1, newValue: 1.2 }),
      ev({ day: 19, oldValue: 1.2, newValue: 1.3 }),
    ]);
    const [e] = await new AdaptationService(prisma).explanations('G');
    expect(e.from).toBe(1);
    expect(e.to).toBe(1.3);
    expect(e.changePct).toBe(30);
    expect(e.count).toBe(3);
    expect(e.summary).toContain('фактор «Пт»');
    expect(e.summary).toContain('3× всё распродано (дни 5, 12, 19)');
  });

  it('forgets history covered by a reset, keeps what the reset did not cover', async () => {
    const { prisma } = fakePrisma([
      ev({ day: 3, productId: 'MILK' }),
      ev({ day: 3, productId: 'BREAD', key: 'TREND' }),
      ev({ day: 4, source: 'RESET', key: 'ALL', productId: 'MILK', locationId: null, rule: 'reset' }),
      ev({ day: 6, productId: 'MILK', oldValue: 1, newValue: 1.05, rule: 'forecast_error' }),
    ]);
    const res = await new AdaptationService(prisma).explanations('G');
    const milk = res.find((r) => r.productId === 'MILK')!;
    expect(milk.count).toBe(1); // only the post-reset event
    expect(milk.from).toBe(1);
    expect(milk.to).toBe(1.05);
    expect(res.find((r) => r.productId === 'BREAD')).toBeDefined(); // not covered by the MILK reset
  });
});

describe('AdaptationService.overrideParam', () => {
  it('clamps manual values to the bounds and logs a USER event', async () => {
    const params = [{ id: 'P1', gameId: 'G', locationId: 'L1', productId: 'MILK', key: 'TREND', value: 1, min: 0.5, max: 2 }];
    const { prisma, created } = fakePrisma([], params);
    await new AdaptationService(prisma).overrideParam('G', 'P1', 5);
    expect(params[0].value).toBe(2);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ source: 'USER', rule: 'manual', oldValue: 1, newValue: 2, key: 'TREND' });
    expect(created[0].message).toContain('ограничено диапазоном');
  });
});
