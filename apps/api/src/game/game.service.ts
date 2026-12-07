/**
 * Game actions. All business rules for a simulated day live in the pure engine
 * (src/domain/engine.ts); this service loads state from Postgres, calls it and saves the result.
 */
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Game, Product, Stage } from '@prisma/client';
import {
  BRANCH_FOOTFALL,
  BRANCH_OPEN_COST,
  BRANCH_WORKING_CAPITAL,
  dowOf,
  MAX_LOCATIONS,
  productsForStage,
  STAGE_ORDER,
  STAGES,
  START_CASH,
  WEEKDAY_LONG,
} from '../domain/catalog';
import { EngineState, forecastFor, runDay, Weights } from '../domain/engine';
import { suggestedOrder } from '../domain/forecast';
import { expiresOnDay } from '../domain/simulation';
import { HEATWAVES, MARKET } from '../domain/market';
import { AdaptationService } from '../adaptation/adaptation.service';
import { PrismaService, Tx } from '../prisma.service';
import { ReportService } from '../report/report.service';

@Injectable()
export class GameService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly adaptation: AdaptationService,
    private readonly reports: ReportService,
  ) {}

  // ---------- helpers ----------

  private async getGame(tx: Tx, id: string): Promise<Game> {
    const game = await tx.game.findUnique({ where: { id } });
    if (!game) throw new NotFoundException('Игра не найдена');
    return game;
  }

  private assertActive(game: Game) {
    if (game.status !== 'ACTIVE') throw new BadRequestException('Игра окончена (банкротство). Начните новую игру.');
  }

  private nextStage(stage: Stage): Stage | null {
    return (STAGE_ORDER[STAGE_ORDER.indexOf(stage) + 1] as Stage) ?? null;
  }

  /** Human-readable reasons why the upgrade is not available yet (empty = allowed). */
  private upgradeProblems(game: Game): string[] {
    const req = STAGES[game.stage].upgrade;
    if (!req) return ['Это уже последняя стадия'];
    const problems: string[] = [];
    if (game.status !== 'ACTIVE') problems.push('игра окончена');
    if (game.day - 1 < req.minDaysPlayed) problems.push(`нужно отработать ${req.minDaysPlayed} дн. (сейчас ${game.day - 1})`);
    const need = req.cost + req.workingCapital;
    if (game.cash < need) problems.push(`нужно ${need} ₽ в кассе: ${req.cost} ₽ на расширение + ${req.workingCapital} ₽ оборотных средств на закупки (не хватает ${need - game.cash} ₽)`);
    return problems;
  }

  private branchProblems(game: Game, locationCount: number): string[] {
    const problems: string[] = [];
    if (game.stage !== 'CHAIN') problems.push('филиалы доступны на стадии «Сеть»');
    if (locationCount >= MAX_LOCATIONS) problems.push(`максимум ${MAX_LOCATIONS} точки`);
    const need = BRANCH_OPEN_COST + BRANCH_WORKING_CAPITAL;
    if (game.cash < need) problems.push(`нужно ${need} ₽: ${BRANCH_OPEN_COST} ₽ на открытие + ${BRANCH_WORKING_CAPITAL} ₽ оборотных средств (не хватает ${need - game.cash} ₽)`);
    return problems;
  }

  /** Load everything the pure engine needs. */
  private async loadEngineState(tx: Tx, game: Game): Promise<EngineState & { products: Record<string, Product> }> {
    const [rules, locations, products, params] = await Promise.all([
      this.adaptation.rules(tx, game.id),
      tx.location.findMany({ where: { gameId: game.id }, include: { listings: true, batches: true }, orderBy: { sortOrder: 'asc' } }),
      tx.product.findMany(),
      tx.adaptationParam.findMany({ where: { gameId: game.id } }),
    ]);
    return {
      seed: game.seed,
      day: game.day,
      cash: game.cash,
      autoReorder: game.autoReorder,
      autoPricing: game.autoPricing,
      rules,
      products: Object.fromEntries(products.map((p) => [p.id, p])),
      locations: locations.map((l) => {
        const weights: Record<string, Weights> = {};
        for (const p of params.filter((x) => x.locationId === l.id)) (weights[p.productId] ??= {} as Weights)[p.key] = p.value;
        const stock: EngineState['locations'][number]['stock'] = {};
        for (const b of l.batches) (stock[b.productId] ??= []).push({ id: b.id, qty: b.qty, unitCost: b.unitCost, receivedDay: b.receivedDay, expiresOnDay: b.expiresOnDay });
        return {
          id: l.id,
          name: l.name,
          footfall: l.footfall,
          rentPerDay: l.rentPerDay,
          salaryPerDay: l.salaryPerDay,
          prices: Object.fromEntries(l.listings.map((x) => [x.productId, x.price])),
          stock,
          weights,
        };
      }),
    };
  }

  // ---------- game lifecycle ----------

  async create(seed?: number) {
    const s = seed ?? Math.floor(Math.random() * 1_000_000);
    const id = await this.prisma.$transaction(async (tx) => {
      const game = await tx.game.create({ data: { seed: s, cash: START_CASH, config: { create: {} } } });
      const rules = STAGES.KIOSK;
      const loc = await tx.location.create({
        data: { gameId: game.id, name: rules.mainLocationName, footfall: rules.mainFootfall, rentPerDay: rules.rentPerDay, salaryPerDay: rules.salaryPerDay, openedOnDay: 1 },
      });
      const products = await tx.product.findMany({ where: { id: { in: productsForStage('KIOSK').map((p) => p.id) } } });
      await tx.listing.createMany({ data: products.map((p) => ({ locationId: loc.id, productId: p.id, price: p.refPrice })) });
      for (const p of products) await this.adaptation.createParams(tx, game.id, loc.id, p);
      return game.id;
    });
    return this.state(id);
  }

  async current() {
    const game = await this.prisma.game.findFirst({ orderBy: { createdAt: 'desc' } });
    if (!game) throw new NotFoundException('Игр ещё нет');
    return this.state(game.id);
  }

  /** Everything the main screen needs: cash, stage, stock, prices and tomorrow's forecast with its breakdown. */
  async state(id: string) {
    const game = await this.getGame(this.prisma, id);
    const engine = await this.loadEngineState(this.prisma, game);
    const products = engine.products;
    const dbLocations = await this.prisma.location.findMany({ where: { gameId: id }, orderBy: { sortOrder: 'asc' } });

    const locations = engine.locations.map((loc) => {
      const db = dbLocations.find((l) => l.id === loc.id)!;
      const items = Object.keys(loc.prices)
        .sort((a, b) => products[a].sortOrder - products[b].sortOrder)
        .map((productId) => {
          const p = products[productId];
          const batches = (loc.stock[productId] ?? []).sort((a, b) => a.expiresOnDay - b.expiresOnDay);
          const onHand = batches.reduce((s, b) => s + b.qty, 0);
          const fc = forecastFor(engine, loc, productId, game.day);
          const w = loc.weights[productId];
          return {
            productId,
            name: p.name,
            unit: p.unit,
            unitCost: p.unitCost,
            refPrice: p.refPrice,
            elasticity: p.elasticity,
            shelfLifeDays: p.shelfLifeDays,
            price: loc.prices[productId],
            onHand,
            expiringToday: batches.filter((b) => b.expiresOnDay <= game.day).reduce((s, b) => s + b.qty, 0),
            batches: batches.map((b) => ({ qty: b.qty, expiresOnDay: b.expiresOnDay })),
            forecast: fc.value,
            factors: fc.factors,
            safety: w.SAFETY,
            markup: w.MARKUP,
            suggestedQty: suggestedOrder(fc.value, w.SAFETY, onHand),
          };
        });
      return { id: loc.id, name: loc.name, footfall: loc.footfall, rentPerDay: loc.rentPerDay, salaryPerDay: loc.salaryPerDay, openedOnDay: db.openedOnDay, items };
    });

    const stageRules = STAGES[game.stage];
    const next = this.nextStage(game.stage);
    const daysPlayed = game.day - 1;
    const req = stageRules.upgrade;
    const upgrade =
      next && req
        ? {
            stage: next,
            title: STAGES[next].title,
            cost: req.cost,
            workingCapital: req.workingCapital,
            cashNeeded: req.cost + req.workingCapital,
            minDaysPlayed: req.minDaysPlayed,
            unlocks: STAGES[next].unlocks,
            eligible: this.upgradeProblems(game).length === 0,
            missing: this.upgradeProblems(game),
          }
        : null;

    return {
      id: game.id,
      seed: game.seed,
      stage: game.stage,
      stageTitle: stageRules.title,
      stageUnlocks: stageRules.unlocks,
      status: game.status,
      day: game.day,
      daysPlayed,
      dow: dowOf(game.day),
      weekdayName: WEEKDAY_LONG[dowOf(game.day)],
      cash: game.cash,
      autoReorder: game.autoReorder,
      autoPricing: game.autoPricing,
      canAutoReorder: game.stage !== 'KIOSK',
      canAutoPricing: game.stage === 'CHAIN',
      upgrade,
      branch:
        game.stage === 'CHAIN'
          ? {
              cost: BRANCH_OPEN_COST,
              workingCapital: BRANCH_WORKING_CAPITAL,
              cashNeeded: BRANCH_OPEN_COST + BRANCH_WORKING_CAPITAL,
              canOpen: this.branchProblems(game, locations.length).length === 0,
              missing: this.branchProblems(game, locations.length),
              max: MAX_LOCATIONS,
              count: locations.length,
            }
          : null,
      fixedCostsPerDay: locations.reduce((s, l) => s + l.rentPerDay + l.salaryPerDay, 0),
      locations,
    };
  }

  /** Hidden market — only for the "debug: show true demand" toggle. */
  truth() {
    return { heatwaves: HEATWAVES, products: Object.fromEntries(Object.entries(MARKET).map(([k, v]) => [k, { weekday: v.weekday, story: v.story }])) };
  }

  // ---------- player actions ----------

  async purchase(id: string, locationId: string, items: Array<{ productId: string; qty: number }>) {
    return this.prisma.$transaction(async (tx) => {
      const game = await this.getGame(tx, id);
      this.assertActive(game);
      const loc = await tx.location.findFirst({ where: { id: locationId, gameId: id }, include: { listings: true } });
      if (!loc) throw new NotFoundException('Точка не найдена');
      const products = await tx.product.findMany({ where: { id: { in: items.map((i) => i.productId) } } });
      const lines = items
        .filter((i) => i.qty > 0)
        .map((i) => {
          const p = products.find((x) => x.id === i.productId);
          if (!p || !loc.listings.some((l) => l.productId === i.productId)) throw new BadRequestException(`Товар ${i.productId} не продаётся в этой точке`);
          return { p, qty: i.qty, cost: i.qty * p.unitCost };
        });
      if (!lines.length) throw new BadRequestException('Укажите количество хотя бы для одного товара');
      const total = lines.reduce((s, l) => s + l.cost, 0);
      if (total > game.cash) throw new BadRequestException(`Не хватает денег: закупка стоит ${total} ₽, в кассе ${game.cash} ₽`);

      for (const l of lines) {
        await tx.stockBatch.create({
          data: { locationId, productId: l.p.id, qty: l.qty, unitCost: l.p.unitCost, receivedDay: game.day, expiresOnDay: expiresOnDay(game.day, l.p.shelfLifeDays) },
        });
        await tx.ledgerEntry.create({
          data: { gameId: id, locationId, day: game.day, type: 'PURCHASE', amount: -l.cost, productId: l.p.id, qty: l.qty, memo: `Закупка: ${l.p.name} × ${l.qty} по ${l.p.unitCost} ₽` },
        });
      }
      await tx.game.update({ where: { id }, data: { cash: { decrement: total } } });
      return { total, lines: lines.map((l) => ({ productId: l.p.id, name: l.p.name, qty: l.qty, cost: l.cost, expiresOnDay: expiresOnDay(game.day, l.p.shelfLifeDays) })) };
    });
  }

  async setPrices(id: string, locationId: string, prices: Array<{ productId: string; price: number }>) {
    const game = await this.getGame(this.prisma, id);
    this.assertActive(game);
    if (game.autoPricing) throw new BadRequestException('Включено автоценообразование — выключите его, чтобы менять цены вручную');
    const loc = await this.prisma.location.findFirst({ where: { id: locationId, gameId: id }, include: { listings: true } });
    if (!loc) throw new NotFoundException('Точка не найдена');
    const changed: Array<{ productId: string; oldPrice: number; newPrice: number }> = [];
    await this.prisma.$transaction(async (tx) => {
      for (const { productId, price } of prices) {
        const listing = loc.listings.find((l) => l.productId === productId);
        if (!listing) throw new BadRequestException(`Товар ${productId} не продаётся в этой точке`);
        if (listing.price !== price) {
          await tx.listing.update({ where: { locationId_productId: { locationId, productId } }, data: { price } });
          changed.push({ productId, oldPrice: listing.price, newPrice: price });
        }
      }
    });
    return { changed };
  }

  /** Simulate one day: load → pure engine → persist everything in one transaction. */
  async runDay(id: string) {
    const out = await this.prisma.$transaction(
      async (tx) => {
        const game = await this.getGame(tx, id);
        this.assertActive(game);
        const state = await this.loadEngineState(tx, game);
        const out = runDay(state);

        await tx.salesRecord.createMany({ data: out.records.map((r) => ({ ...r, gameId: id, forecastBreakdown: { ...r.forecastBreakdown } })) });
        await tx.ledgerEntry.createMany({ data: out.ledger.map((e) => ({ ...e, gameId: id })) });
        for (const c of out.paramChanges) {
          await tx.adaptationParam.update({
            where: { locationId_productId_key: { locationId: c.locationId, productId: c.productId, key: c.key } },
            data: { value: c.newValue, updatedDay: out.day },
          });
        }
        await tx.adaptationEvent.createMany({
          data: out.paramChanges.map((c) => ({
            gameId: id,
            day: out.day,
            locationId: c.locationId,
            productId: c.productId,
            key: c.key,
            oldValue: c.oldValue,
            newValue: c.newValue,
            source: 'SALES' as const,
            rule: c.rule,
            evidence: { ...c.evidence },
            message: c.message,
          })),
        });
        for (const pc of out.priceChanges) {
          await tx.listing.update({ where: { locationId_productId: { locationId: pc.locationId, productId: pc.productId } }, data: { price: pc.newPrice } });
        }
        // Stock: replace all batches with the engine's end-of-day state (simple and obviously correct).
        await tx.stockBatch.deleteMany({ where: { locationId: { in: out.locations.map((l) => l.id) } } });
        await tx.stockBatch.createMany({
          data: out.locations.flatMap((l) =>
            Object.entries(l.stock).flatMap(([productId, batches]) =>
              batches.map((b) => ({ locationId: l.id, productId, qty: b.qty, unitCost: b.unitCost, receivedDay: b.receivedDay, expiresOnDay: b.expiresOnDay })),
            ),
          ),
        });
        // Optimistic lock: only advance if nobody else ran this day concurrently.
        const upd = await tx.game.updateMany({
          where: { id, day: game.day },
          data: { day: game.day + 1, cash: out.cashAfter, status: out.bankrupt ? 'BANKRUPT' : 'ACTIVE' },
        });
        if (upd.count !== 1) throw new ConflictException('День уже был запущен — обновите страницу');
        return out;
      },
      { timeout: 30_000 },
    );

    const report = await this.reports.dayReport(id, out.day);
    return { ...report, notices: out.notices, priceChanges: out.priceChanges };
  }

  async upgrade(id: string) {
    await this.prisma.$transaction(async (tx) => {
      const game = await this.getGame(tx, id);
      this.assertActive(game);
      const next = this.nextStage(game.stage);
      const req = STAGES[game.stage].upgrade;
      const problems = this.upgradeProblems(game);
      if (!next || !req || problems.length) throw new BadRequestException(`Расширение пока недоступно: ${problems.join('; ')}`);

      const rules = STAGES[next];
      await tx.ledgerEntry.create({ data: { gameId: id, day: game.day, type: 'UPGRADE', amount: -req.cost, memo: `Расширение: ${STAGES[game.stage].title} → ${rules.title}` } });
      await tx.game.update({ where: { id }, data: { stage: next, cash: { decrement: req.cost } } });

      const locations = await tx.location.findMany({ where: { gameId: id }, include: { listings: true }, orderBy: { sortOrder: 'asc' } });
      const main = locations[0];
      await tx.location.update({
        where: { id: main.id },
        data: { name: rules.mainLocationName, footfall: rules.mainFootfall, rentPerDay: rules.rentPerDay, salaryPerDay: rules.salaryPerDay },
      });
      // Newly unlocked products: list them at the reference price with fresh params.
      const unlocked = await tx.product.findMany({ where: { id: { in: productsForStage(next).map((p) => p.id) } } });
      for (const loc of locations) {
        for (const p of unlocked.filter((p) => !loc.listings.some((l) => l.productId === p.id))) {
          await tx.listing.create({ data: { locationId: loc.id, productId: p.id, price: p.refPrice } });
          await this.adaptation.createParams(tx, id, loc.id, p);
        }
      }
    });
    return this.state(id);
  }

  async openLocation(id: string, name?: string) {
    await this.prisma.$transaction(async (tx) => {
      const game = await this.getGame(tx, id);
      this.assertActive(game);
      const locations = await tx.location.findMany({ where: { gameId: id }, include: { listings: true }, orderBy: { sortOrder: 'asc' } });
      const problems = this.branchProblems(game, locations.length);
      if (problems.length) throw new BadRequestException(`Открыть филиал пока нельзя: ${problems.join('; ')}`);

      const main = locations[0];
      const n = locations.length + 1;
      const rules = STAGES.CHAIN;
      const loc = await tx.location.create({
        data: {
          gameId: id,
          name: name?.trim() || `Филиал №${n}`,
          footfall: BRANCH_FOOTFALL[n - 2] ?? 1,
          rentPerDay: rules.rentPerDay,
          salaryPerDay: rules.salaryPerDay,
          openedOnDay: game.day,
          sortOrder: n - 1,
        },
      });
      await tx.listing.createMany({ data: main.listings.map((l) => ({ locationId: loc.id, productId: l.productId, price: l.price })) });
      // Transfer learning: the branch starts with the main shop's learned weights (logged).
      const learned = await this.adaptation.weightsOf(tx, main.id);
      const products = await tx.product.findMany({ where: { id: { in: main.listings.map((l) => l.productId) } } });
      for (const p of products) await this.adaptation.createParams(tx, id, loc.id, p, learned[p.id]);
      await tx.adaptationEvent.create({
        data: {
          gameId: id,
          day: game.day - 1,
          locationId: loc.id,
          key: 'ALL',
          source: 'TRANSFER',
          rule: 'transfer',
          evidence: { fromLocationId: main.id, products: products.length },
          message: `${loc.name}: веса прогноза (тренд, дни недели, страховой запас, наценка) скопированы из «${main.name}» — филиал стартует с опытом.`,
        },
      });
      await tx.ledgerEntry.create({ data: { gameId: id, locationId: loc.id, day: game.day, type: 'LOCATION_OPEN', amount: -BRANCH_OPEN_COST, memo: `Открытие: ${loc.name}` } });
      await tx.game.update({ where: { id }, data: { cash: { decrement: BRANCH_OPEN_COST } } });
    });
    return this.state(id);
  }

  async setAutomation(id: string, dto: { autoReorder?: boolean; autoPricing?: boolean }) {
    const game = await this.getGame(this.prisma, id);
    if (dto.autoReorder && game.stage === 'KIOSK') throw new BadRequestException('Автозаказ откроется на стадии «Магазин»');
    if (dto.autoPricing && game.stage !== 'CHAIN') throw new BadRequestException('Автоцены откроются на стадии «Сеть»');
    await this.prisma.game.update({ where: { id }, data: { autoReorder: dto.autoReorder ?? game.autoReorder, autoPricing: dto.autoPricing ?? game.autoPricing } });
    return this.state(id);
  }
}
