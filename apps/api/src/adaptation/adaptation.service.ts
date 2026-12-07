/**
 * Persistence + read models for adaptation (docs/DESIGN.md §5).
 * The learning rules themselves are pure functions in src/domain/adaptation.ts.
 */
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AdaptationEvent, ParamKey, Prisma } from '@prisma/client';
import { AdaptationRules, DEFAULT_RULES, initialMarkup, PARAM_BOUNDS, RULE_LIMITS } from '../domain/adaptation';
import { WEEKDAY_SHORT } from '../domain/catalog';
import { groupOf, PARAM_KEYS, Weights } from '../domain/engine';
import { MARKET } from '../domain/market';
import { PrismaService, Tx } from '../prisma.service';

export function paramLabel(key: string): string {
  if (key.startsWith('WEEKDAY_')) return `фактор «${WEEKDAY_SHORT[Number(key.slice(8))]}»`;
  return ({ TREND: 'тренд', SAFETY: 'страховой запас', MARKUP: 'наценка', ALL: 'все параметры' } as Record<string, string>)[key] ?? key;
}

const RULE_TEXT: Record<string, string> = {
  stockout: 'всё распродано',
  forecast_error: 'продажи отличались от прогноза',
  expiry: 'списание просрочки',
  low_sell_through: 'плохо продавалось',
  manual: 'ручное изменение',
  transfer: 'перенос опыта из основного магазина',
};

@Injectable()
export class AdaptationService {
  constructor(private readonly prisma: PrismaService) {}

  // ---------- creation ----------

  /** Initial params for a new listing; optionally start from another location's learned values. */
  async createParams(
    tx: Tx,
    gameId: string,
    locationId: string,
    product: { id: string; refPrice: number; unitCost: number },
    startFrom?: Weights,
  ) {
    const data: Prisma.AdaptationParamCreateManyInput[] = PARAM_KEYS.map((key) => {
      const b = PARAM_BOUNDS[groupOf(key)];
      const initial = key === 'MARKUP' ? initialMarkup(product.refPrice, product.unitCost) : b.initial;
      return { gameId, locationId, productId: product.id, key, initialValue: initial, value: startFrom?.[key] ?? initial, min: b.min, max: b.max };
    });
    await tx.adaptationParam.createMany({ data });
  }

  async rules(tx: Tx, gameId: string): Promise<AdaptationRules> {
    const c = await tx.adaptationConfig.findUnique({ where: { gameId } });
    if (!c) return DEFAULT_RULES;
    const { gameId: _ignored, ...rules } = c;
    return rules;
  }

  // ---------- reads ----------

  async params(gameId: string, filter: { locationId?: string; productId?: string }) {
    const [params, products, locations] = await Promise.all([
      this.prisma.adaptationParam.findMany({ where: { gameId, ...filter } }),
      this.prisma.product.findMany(),
      this.prisma.location.findMany({ where: { gameId }, orderBy: { sortOrder: 'asc' } }),
    ]);
    const pname = Object.fromEntries(products.map((p) => [p.id, p.name]));
    const order = Object.fromEntries(products.map((p) => [p.id, p.sortOrder]));
    // Group into one row per location × product so the UI can render a compact table.
    const rows = new Map<string, any>();
    for (const p of params) {
      const id = `${p.locationId}:${p.productId}`;
      if (!rows.has(id)) {
        rows.set(id, {
          locationId: p.locationId,
          locationName: locations.find((l) => l.id === p.locationId)?.name,
          productId: p.productId,
          productName: pname[p.productId],
          sort: order[p.productId],
          truth: MARKET[p.productId] ? { weekday: MARKET[p.productId].weekday, story: MARKET[p.productId].story } : null,
          params: {},
        });
      }
      rows.get(id).params[p.key] = { id: p.id, value: p.value, initialValue: p.initialValue, min: p.min, max: p.max, updatedDay: p.updatedDay };
    }
    const locOrder = Object.fromEntries(locations.map((l) => [l.id, l.sortOrder]));
    return [...rows.values()].sort((a, b) => locOrder[a.locationId] - locOrder[b.locationId] || a.sort - b.sort);
  }

  async events(gameId: string, filter: { productId?: string; sinceDay?: number; limit?: number }) {
    const events = await this.prisma.adaptationEvent.findMany({
      where: { gameId, productId: filter.productId, day: filter.sinceDay ? { gte: filter.sinceDay } : undefined },
      orderBy: { createdAt: 'desc' },
      take: Math.min(filter.limit ?? 200, 1000),
    });
    return events;
  }

  /**
   * "Why did this change?" — groups events by (location, product, param) since the last reset that
   * covers them, and summarises the net change and the data behind it in one sentence.
   */
  async explanations(gameId: string) {
    const [events, products, locations] = await Promise.all([
      this.prisma.adaptationEvent.findMany({ where: { gameId }, orderBy: { createdAt: 'asc' } }),
      this.prisma.product.findMany(),
      this.prisma.location.findMany({ where: { gameId } }),
    ]);
    const pname = Object.fromEntries(products.map((p) => [p.id, p.name]));
    const lname = Object.fromEntries(locations.map((l) => [l.id, l.name]));
    const multiLoc = locations.length > 1;

    const groups = new Map<string, AdaptationEvent[]>();
    for (const e of events) {
      if (e.source === 'RESET') {
        // A reset wipes the explanation history of everything it covered.
        for (const k of groups.keys()) {
          const [loc, prod] = k.split('|');
          if ((!e.locationId || e.locationId === loc) && (!e.productId || e.productId === prod)) groups.set(k, []);
        }
        continue;
      }
      if (!e.productId || !e.locationId || !(PARAM_KEYS as string[]).includes(e.key)) continue;
      const k = `${e.locationId}|${e.productId}|${e.key}`;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(e);
    }

    const result = [];
    for (const [k, list] of groups) {
      if (!list.length) continue;
      const [locationId, productId, key] = k.split('|');
      const first = list[0];
      const last = list[list.length - 1];
      const from = first.oldValue ?? 0;
      const to = last.newValue ?? 0;
      const rel = from ? (to - from) / from : 0;

      // "3× всё распродано (дни 5, 12, 19); 1× продажи отличались от прогноза (день 26)"
      const byRule = new Map<string, number[]>();
      for (const e of list) {
        if (!byRule.has(e.rule)) byRule.set(e.rule, []);
        byRule.get(e.rule)!.push(e.day);
      }
      const reasons = [...byRule.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([rule, days]) => `${days.length}× ${RULE_TEXT[rule] ?? rule} (${days.length > 1 ? 'дни' : 'день'} ${days.slice(-5).join(', ')}${days.length > 5 ? '…' : ''})`);

      const evidence = list
        .slice(-3)
        .map((e) => e.evidence as any)
        .filter((ev) => ev && typeof ev.sold === 'number')
        .map((ev) => ({ day: ev.day, forecast: ev.forecast, sold: ev.sold, available: ev.available, stockout: ev.stockout, expired: ev.expired }));

      const where = multiLoc ? ` · ${lname[locationId]}` : '';
      result.push({
        locationId,
        productId,
        key,
        title: `${pname[productId]}${where} · ${paramLabel(key)}`,
        from,
        to,
        changePct: Math.round(rel * 1000) / 10,
        count: list.length,
        lastDay: last.day,
        summary: `${pname[productId]}: ${paramLabel(key)} ${from.toFixed(2)} → ${to.toFixed(2)} (${rel >= 0 ? '+' : ''}${Math.round(rel * 100)}%) — ${reasons.join('; ')}.`,
        lastMessage: last.message,
        evidence,
      });
    }
    return result.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct)).slice(0, 40);
  }

  async getConfig(gameId: string) {
    const rules = await this.rules(this.prisma, gameId);
    return { rules, defaults: DEFAULT_RULES, limits: RULE_LIMITS };
  }

  // ---------- writes ----------

  async overrideParam(gameId: string, paramId: string, value: number) {
    const game = await this.prisma.game.findUnique({ where: { id: gameId } });
    const p = await this.prisma.adaptationParam.findFirst({ where: { id: paramId, gameId } });
    if (!game || !p) throw new NotFoundException('Параметр не найден');
    const oldValue = p.value;
    const newValue = Math.round(Math.min(p.max, Math.max(p.min, value)) * 10000) / 10000;
    if (newValue === oldValue) return p;
    const product = await this.prisma.product.findUnique({ where: { id: p.productId } });
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.adaptationParam.update({ where: { id: p.id }, data: { value: newValue, updatedDay: game.day - 1 } });
      await tx.adaptationEvent.create({
        data: {
          gameId,
          day: game.day - 1,
          locationId: p.locationId,
          productId: p.productId,
          key: p.key,
          oldValue,
          newValue,
          source: 'USER',
          rule: 'manual',
          evidence: { by: 'user', requested: value, clampedTo: [p.min, p.max] },
          message: `${product?.name}: ${paramLabel(p.key)} ${oldValue.toFixed(2)} → ${newValue.toFixed(2)} — изменено вручную${newValue !== value ? ` (ограничено диапазоном ${p.min}–${p.max})` : ''}.`,
        },
      });
      return updated;
    });
  }

  async updateConfig(gameId: string, patch: Partial<AdaptationRules>) {
    const game = await this.prisma.game.findUnique({ where: { id: gameId } });
    if (!game) throw new NotFoundException('Игра не найдена');
    const current = await this.rules(this.prisma, gameId);
    const changes: Array<[keyof AdaptationRules, number, number]> = [];
    for (const [k, v] of Object.entries(patch) as Array<[keyof AdaptationRules, number | undefined]>) {
      if (v === undefined) continue;
      const lim = RULE_LIMITS[k];
      if (v < lim.min || v > lim.max) throw new BadRequestException(`${lim.label}: допустимо ${lim.min}–${lim.max}`);
      if (v !== current[k]) changes.push([k, current[k], v]);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.adaptationConfig.upsert({ where: { gameId }, create: { gameId, ...current, ...patch }, update: patch });
      for (const [k, oldValue, newValue] of changes) {
        await tx.adaptationEvent.create({
          data: {
            gameId,
            day: game.day - 1,
            key: `config.${k}`,
            oldValue,
            newValue,
            source: 'USER',
            rule: 'manual',
            evidence: { by: 'user' },
            message: `Правило «${RULE_LIMITS[k].label}»: ${oldValue} → ${newValue} — изменено вручную.`,
          },
        });
      }
    });
    return this.getConfig(gameId);
  }

  /** Reset learned params (all or scoped) to their initial values. A full reset also restores the rules. */
  async reset(gameId: string, scope: { locationId?: string; productId?: string }) {
    const game = await this.prisma.game.findUnique({ where: { id: gameId } });
    if (!game) throw new NotFoundException('Игра не найдена');
    const full = !scope.locationId && !scope.productId;
    return this.prisma.$transaction(async (tx) => {
      const params = await tx.adaptationParam.findMany({ where: { gameId, ...scope } });
      const changed = params.filter((p) => p.value !== p.initialValue);
      for (const p of changed) {
        await tx.adaptationParam.update({ where: { id: p.id }, data: { value: p.initialValue, updatedDay: game.day - 1 } });
      }
      if (full) await tx.adaptationConfig.update({ where: { gameId }, data: DEFAULT_RULES });
      const product = scope.productId ? await tx.product.findUnique({ where: { id: scope.productId } }) : null;
      const what = product ? `«${product.name}»` : 'всех товаров';
      await tx.adaptationEvent.create({
        data: {
          gameId,
          day: game.day - 1,
          locationId: scope.locationId ?? null,
          productId: scope.productId ?? null,
          key: 'ALL',
          source: 'RESET',
          rule: 'reset',
          evidence: { scope, paramsReset: changed.length, rulesReset: full },
          message: `Сброс адаптации для ${what}: ${changed.length} параметр(ов) возвращены к начальным значениям${full ? ', правила — к значениям по умолчанию' : ''}.`,
        },
      });
      return { paramsReset: changed.length, rulesReset: full };
    });
  }

  /** Current weights of a location as a plain object (used to seed a new branch). */
  async weightsOf(tx: Tx, locationId: string): Promise<Record<string, Weights>> {
    const params = await tx.adaptationParam.findMany({ where: { locationId } });
    const out: Record<string, Weights> = {};
    for (const p of params) (out[p.productId] ??= {} as Weights)[p.key as ParamKey] = p.value;
    return out;
  }
}
