/**
 * Adaptation rules — the heart of the project (docs/DESIGN.md §5).
 *
 * Pure functions: given what was OBSERVED on a day (forecast, sold, available, expired) and the
 * current weights, return the list of weight changes with a human-readable reason for each.
 * They never see the hidden true demand — a real shop can't either.
 */
import { WEEKDAY_SHORT } from './catalog';
import { round } from './forecast';

export interface AdaptationRules {
  lrTrend: number;
  lrWeekday: number;
  deadBand: number;
  errorClamp: number;
  stockoutUplift: number;
  safetyStep: number;
  markupStep: number;
}

export const DEFAULT_RULES: AdaptationRules = {
  lrTrend: 0.1,
  lrWeekday: 0.25,
  deadBand: 0.05,
  errorClamp: 0.5,
  stockoutUplift: 1.15,
  safetyStep: 0.05,
  markupStep: 0.05,
};

/** Allowed ranges for rules edited from the UI. */
export const RULE_LIMITS: Record<keyof AdaptationRules, { min: number; max: number; label: string }> = {
  lrTrend: { min: 0, max: 1, label: 'Скорость обучения тренда' },
  lrWeekday: { min: 0, max: 1, label: 'Скорость обучения дня недели' },
  deadBand: { min: 0, max: 0.5, label: 'Мёртвая зона ошибки' },
  errorClamp: { min: 0.05, max: 1, label: 'Ограничение ошибки' },
  stockoutUplift: { min: 1, max: 2, label: 'Надбавка при распродаже' },
  safetyStep: { min: 0, max: 0.5, label: 'Шаг страхового запаса' },
  markupStep: { min: 0, max: 0.5, label: 'Шаг наценки' },
};

export type ParamGroup = 'TREND' | 'WEEKDAY' | 'SAFETY' | 'MARKUP';

/** Initial value and hard bounds for each learned parameter. MARKUP's initial value is per product. */
export const PARAM_BOUNDS: Record<ParamGroup, { min: number; max: number; initial: number }> = {
  TREND: { min: 0.5, max: 2.0, initial: 1.0 },
  WEEKDAY: { min: 0.5, max: 2.0, initial: 1.0 },
  SAFETY: { min: 1.0, max: 1.8, initial: 1.2 },
  MARKUP: { min: 1.15, max: 3.0, initial: 1.5 },
};

export function initialMarkup(refPrice: number, unitCost: number): number {
  return clamp(round(refPrice / unitCost, 4), PARAM_BOUNDS.MARKUP.min, PARAM_BOUNDS.MARKUP.max);
}

export interface DayObservation {
  day: number;
  dow: number;
  productName: string;
  forecast: number;
  sold: number;
  available: number;
  expired: number;
  price: number;
}

export interface CurrentWeights {
  trend: number;
  weekday: number; // the factor for obs.dow
  safety: number;
  markup: number;
}

export interface Evidence {
  day: number;
  dow: number;
  forecast: number;
  sold: number;
  available: number;
  stockout: boolean;
  expired: number;
  price: number;
  /** Demand estimate used for learning (sold, or sold × uplift on a stockout). */
  observedDemand: number;
  /** Relative forecast error r after clamping (null if demand learning was skipped). */
  error: number | null;
  /** Why demand learning was skipped, if it was. */
  skipped: string | null;
}

export interface ProposedChange {
  group: ParamGroup;
  oldValue: number;
  newValue: number;
  rule: 'forecast_error' | 'stockout' | 'expiry' | 'low_sell_through';
  message: string;
}

export interface AdaptationResult {
  evidence: Evidence;
  changes: ProposedChange[];
}

export function clamp(x: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, x));
}

const fmt = (x: number, d = 2) => x.toFixed(d);
const pct = (x: number) => `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`;

/**
 * Run all rules for one product/location/day.
 * @param autoPricing markup is learned only while auto-pricing is on (otherwise the player sets prices)
 */
export function adaptAfterDay(
  obs: DayObservation,
  w: CurrentWeights,
  rules: AdaptationRules,
  opts: { autoPricing: boolean },
): AdaptationResult {
  const stockout = obs.available > 0 && obs.sold === obs.available;
  const changes: ProposedChange[] = [];

  // ---------- §5.1 Demand weights: trend + weekday ----------
  // On a stockout the true demand is unknown but at least `sold` → assume ~15% unmet demand
  // and never let a stockout LOWER the forecast (censored observation).
  const observedDemand = stockout ? Math.max(obs.sold * rules.stockoutUplift, obs.forecast) : obs.sold;

  let error: number | null = null;
  let skipped: string | null = null;
  if (obs.available === 0) skipped = 'нет товара на полке — нет данных о спросе';
  else if (obs.forecast < 0.5) skipped = 'прогноз почти нулевой';
  else {
    const r = clamp((observedDemand - obs.forecast) / obs.forecast, -rules.errorClamp, rules.errorClamp);
    if (Math.abs(r) < rules.deadBand) skipped = `ошибка ${pct(r)} в пределах мёртвой зоны ±${Math.round(rules.deadBand * 100)}%`;
    else {
      error = round(r, 4);
      const why = stockout
        ? `всё распродано (${obs.sold}/${obs.available}) при прогнозе ${fmt(obs.forecast, 1)} → спрос выше, оценка ≥ ${fmt(observedDemand, 1)} (${pct(r)})`
        : `продано ${obs.sold} при прогнозе ${fmt(obs.forecast, 1)} (ошибка ${pct(r)})`;

      const tb = PARAM_BOUNDS.TREND;
      const newTrend = round(clamp(w.trend + rules.lrTrend * r, tb.min, tb.max), 4);
      if (newTrend !== w.trend) {
        changes.push({
          group: 'TREND',
          oldValue: w.trend,
          newValue: newTrend,
          rule: stockout ? 'stockout' : 'forecast_error',
          message: `${obs.productName}: тренд ${fmt(w.trend, 3)} → ${fmt(newTrend, 3)} — ${why}.`,
        });
      }

      const wb = PARAM_BOUNDS.WEEKDAY;
      const newWeekday = round(clamp(w.weekday + rules.lrWeekday * r, wb.min, wb.max), 4);
      if (newWeekday !== w.weekday) {
        changes.push({
          group: 'WEEKDAY',
          oldValue: w.weekday,
          newValue: newWeekday,
          rule: stockout ? 'stockout' : 'forecast_error',
          message: `${obs.productName}: фактор «${WEEKDAY_SHORT[obs.dow]}» ${fmt(w.weekday, 3)} → ${fmt(newWeekday, 3)} — ${why}.`,
        });
      }
    }
  }

  // ---------- §5.2 Safety factor: stockouts push up, spoilage pushes down ----------
  const sb = PARAM_BOUNDS.SAFETY;
  const expired = obs.expired > 0;
  if (stockout !== expired) {
    const newSafety = round(clamp(w.safety + (stockout ? 1 : -1) * rules.safetyStep, sb.min, sb.max), 4);
    if (newSafety !== w.safety) {
      changes.push({
        group: 'SAFETY',
        oldValue: w.safety,
        newValue: newSafety,
        rule: stockout ? 'stockout' : 'expiry',
        message: stockout
          ? `${obs.productName}: страховой запас ×${fmt(w.safety)} → ×${fmt(newSafety)} — товар закончился (${obs.sold}/${obs.available}), заказываем с бо́льшим запасом.`
          : `${obs.productName}: страховой запас ×${fmt(w.safety)} → ×${fmt(newSafety)} — списано ${obs.expired} шт. просрочки, заказываем меньше.`,
      });
    }
  }

  // ---------- §5.3 Markup (auto-pricing only) ----------
  if (opts.autoPricing && obs.available > 0) {
    const sellThrough = obs.sold / obs.available;
    const up = stockout;
    const down = expired || sellThrough < 0.5;
    if (up !== down) {
      const mb = PARAM_BOUNDS.MARKUP;
      const newMarkup = round(clamp(w.markup + (up ? 1 : -1) * rules.markupStep, mb.min, mb.max), 4);
      if (newMarkup !== w.markup) {
        changes.push({
          group: 'MARKUP',
          oldValue: w.markup,
          newValue: newMarkup,
          rule: up ? 'stockout' : expired ? 'expiry' : 'low_sell_through',
          message: up
            ? `${obs.productName}: наценка ×${fmt(w.markup)} → ×${fmt(newMarkup)} — спрос превысил запас, цену можно поднять.`
            : `${obs.productName}: наценка ×${fmt(w.markup)} → ×${fmt(newMarkup)} — ${
                expired ? `списано ${obs.expired} шт.` : `продано лишь ${Math.round(sellThrough * 100)}% запаса`
              }, снижаем цену.`,
        });
      }
    }
  }

  return {
    evidence: {
      day: obs.day,
      dow: obs.dow,
      forecast: obs.forecast,
      sold: obs.sold,
      available: obs.available,
      stockout,
      expired: obs.expired,
      price: obs.price,
      observedDemand: round(observedDemand, 2),
      error,
      skipped,
    },
    changes,
  };
}
