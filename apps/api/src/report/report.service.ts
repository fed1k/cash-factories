/** Read models: day report, ledger and time series for charts. */
import { Injectable, NotFoundException } from '@nestjs/common';
import { LedgerType } from '@prisma/client';
import { dowOf, START_CASH, WEEKDAY_LONG } from '../domain/catalog';
import { isHeatwave } from '../domain/market';
import { PrismaService } from '../prisma.service';

@Injectable()
export class ReportService {
  constructor(private readonly prisma: PrismaService) {}

  private async names(gameId: string) {
    const [products, locations] = await Promise.all([
      this.prisma.product.findMany(),
      this.prisma.location.findMany({ where: { gameId }, orderBy: { sortOrder: 'asc' } }),
    ]);
    return { products: Object.fromEntries(products.map((p) => [p.id, p])), locations };
  }

  /** Everything that happened on one simulated day — shown right after "Run day". */
  async dayReport(gameId: string, day: number) {
    const game = await this.prisma.game.findUnique({ where: { id: gameId } });
    if (!game) throw new NotFoundException('Игра не найдена');
    if (day < 1 || day >= game.day) throw new NotFoundException(`День ${day} ещё не наступил`);

    const [records, ledger, events, before, { products, locations }] = await Promise.all([
      this.prisma.salesRecord.findMany({ where: { gameId, day } }),
      this.prisma.ledgerEntry.findMany({ where: { gameId, day }, orderBy: { createdAt: 'asc' } }),
      this.prisma.adaptationEvent.findMany({ where: { gameId, day, source: 'SALES' }, orderBy: { createdAt: 'asc' } }),
      this.prisma.ledgerEntry.aggregate({ where: { gameId, day: { lt: day } }, _sum: { amount: true } }),
      this.names(gameId),
    ]);

    const sum = (types: LedgerType[], locationId?: string) =>
      ledger.filter((e) => types.includes(e.type) && (!locationId || e.locationId === locationId)).reduce((s, e) => s + e.amount, 0);

    const perLocation = locations
      .filter((l) => records.some((r) => r.locationId === l.id))
      .map((l) => {
        const recs = records
          .filter((r) => r.locationId === l.id)
          .sort((a, b) => products[a.productId].sortOrder - products[b.productId].sortOrder)
          .map((r) => ({ ...r, productName: products[r.productId].name, error: r.forecast > 0 ? Math.round(((r.sold - r.forecast) / r.forecast) * 100) : null }));
        const revenue = recs.reduce((s, r) => s + r.revenue, 0);
        const cogs = recs.reduce((s, r) => s + r.cogs, 0);
        const writeoffCost = ledger.filter((e) => e.type === 'WRITEOFF' && e.locationId === l.id).reduce((s, e) => s + (e.costValue ?? 0), 0);
        const fixed = -sum(['RENT', 'SALARY'], l.id);
        return {
          locationId: l.id,
          name: l.name,
          records: recs,
          revenue,
          cogs,
          grossProfit: revenue - cogs,
          writeoffCost,
          fixedCosts: fixed,
          // P&L: revenue − cost of goods sold − spoiled goods at cost − rent/salary
          netProfit: revenue - cogs - writeoffCost - fixed,
          purchases: -sum(['PURCHASE'], l.id),
        };
      });

    const cashStart = START_CASH + (before._sum.amount ?? 0);
    const cashDelta = ledger.reduce((s, e) => s + e.amount, 0);
    return {
      day,
      dow: dowOf(day),
      weekdayName: WEEKDAY_LONG[dowOf(day)],
      heatwave: isHeatwave(day),
      cashStart,
      cashEnd: cashStart + cashDelta,
      cashDelta,
      totals: {
        revenue: perLocation.reduce((s, l) => s + l.revenue, 0),
        cogs: perLocation.reduce((s, l) => s + l.cogs, 0),
        writeoffCost: perLocation.reduce((s, l) => s + l.writeoffCost, 0),
        fixedCosts: perLocation.reduce((s, l) => s + l.fixedCosts, 0),
        netProfit: perLocation.reduce((s, l) => s + l.netProfit, 0),
        purchases: perLocation.reduce((s, l) => s + l.purchases, 0),
        soldUnits: records.reduce((s, r) => s + r.sold, 0),
        stockouts: records.filter((r) => r.stockout).length,
        expiredUnits: records.reduce((s, r) => s + r.expired, 0),
      },
      locations: perLocation,
      ledger,
      adaptationEvents: events.map((e) => ({ ...e, productName: e.productId ? products[e.productId]?.name : null })),
    };
  }

  async ledger(gameId: string, filter: { day?: number; type?: LedgerType; locationId?: string }) {
    const entries = await this.prisma.ledgerEntry.findMany({
      where: { gameId, day: filter.day, type: filter.type, locationId: filter.locationId },
      orderBy: [{ day: 'desc' }, { createdAt: 'desc' }],
      take: 2000,
    });
    const totals: Record<string, number> = {};
    for (const e of entries) totals[e.type] = (totals[e.type] ?? 0) + (e.type === 'WRITEOFF' ? -(e.costValue ?? 0) : e.amount);
    return { entries, totals };
  }

  /** Per-day series for charts + per-location totals (consolidated report for the Chain stage). */
  async summary(gameId: string) {
    const game = await this.prisma.game.findUnique({ where: { id: gameId } });
    if (!game) throw new NotFoundException('Игра не найдена');
    const [records, ledger, events, { locations }] = await Promise.all([
      this.prisma.salesRecord.findMany({ where: { gameId } }),
      this.prisma.ledgerEntry.findMany({ where: { gameId } }),
      this.prisma.adaptationEvent.findMany({ where: { gameId, source: 'SALES' }, select: { day: true } }),
      this.names(gameId),
    ]);

    const days = [];
    let cash = START_CASH;
    for (let d = 1; d < game.day; d++) {
      const recs = records.filter((r) => r.day === d);
      const led = ledger.filter((e) => e.day === d);
      cash += led.reduce((s, e) => s + e.amount, 0);
      const revenue = recs.reduce((s, r) => s + r.revenue, 0);
      const cogs = recs.reduce((s, r) => s + r.cogs, 0);
      const writeoff = led.filter((e) => e.type === 'WRITEOFF').reduce((s, e) => s + (e.costValue ?? 0), 0);
      const fixed = -led.filter((e) => e.type === 'RENT' || e.type === 'SALARY').reduce((s, e) => s + e.amount, 0);
      // Error the PLAYER can see: |forecast − sold| / sold on days without a stockout (sold = demand then).
      const clean = recs.filter((r) => !r.stockout && r.available > 0 && r.sold > 0);
      // Error vs the hidden true demand (debug only): the real measure of forecast quality.
      const withDemand = recs.filter((r) => r.trueDemand > 0);
      days.push({
        day: d,
        dow: dowOf(d),
        cash,
        revenue,
        netProfit: revenue - cogs - writeoff - fixed,
        writeoff,
        stockouts: recs.filter((r) => r.stockout).length,
        observedError: clean.length ? Math.round((clean.reduce((s, r) => s + Math.abs(r.forecast - r.sold) / r.sold, 0) / clean.length) * 1000) / 10 : null,
        trueError: withDemand.length ? Math.round((withDemand.reduce((s, r) => s + Math.abs(r.forecast - r.trueDemand) / r.trueDemand, 0) / withDemand.length) * 1000) / 10 : null,
        paramChanges: events.filter((e) => e.day === d).length,
      });
    }

    const perLocation = locations.map((l) => {
      const recs = records.filter((r) => r.locationId === l.id);
      const led = ledger.filter((e) => e.locationId === l.id);
      const revenue = recs.reduce((s, r) => s + r.revenue, 0);
      const cogs = recs.reduce((s, r) => s + r.cogs, 0);
      const writeoff = led.filter((e) => e.type === 'WRITEOFF').reduce((s, e) => s + (e.costValue ?? 0), 0);
      const fixed = -led.filter((e) => e.type === 'RENT' || e.type === 'SALARY').reduce((s, e) => s + e.amount, 0);
      return {
        locationId: l.id,
        name: l.name,
        openedOnDay: l.openedOnDay,
        revenue,
        cogs,
        writeoff,
        fixed,
        netProfit: revenue - cogs - writeoff - fixed,
        soldUnits: recs.reduce((s, r) => s + r.sold, 0),
        stockouts: recs.filter((r) => r.stockout).length,
      };
    });

    return { days, perLocation, cash: game.cash };
  }
}
