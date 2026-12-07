/**
 * The HIDDEN market — the "truth" the forecast model has to discover (docs/DESIGN.md §2).
 *
 * The forecast model starts with all weekday factors = 1 and trend = 1. The real market below has
 * product-specific weekly patterns, trends and events (heatwaves). Adaptation is successful when
 * the learned weights move towards these values. The UI shows them only in "debug" mode.
 *
 * Weekday arrays are Mon..Sun and average to 1.0, so they describe the SHAPE of the week only.
 */

export interface MarketTruth {
  weekday: number[];
  /** Long-term multiplier as a function of day (1 = no trend). */
  trend: (day: number) => number;
  /** Short-term event multiplier (heatwave etc.). */
  event: (day: number) => number;
  /** Short human-readable description of what the model should discover. */
  story: string;
}

/** Heatwaves: water and ice cream sell much better on these days. */
export const HEATWAVES: Array<[number, number]> = [
  [8, 12],
  [29, 33],
];

export function isHeatwave(day: number): boolean {
  return HEATWAVES.some(([from, to]) => day >= from && day <= to);
}

const none = () => 1;
const heatwave = (k: number) => (day: number) => (isHeatwave(day) ? k : 1);

export const MARKET: Record<string, MarketTruth> = {
  MILK: {
    weekday: [0.85, 0.85, 0.9, 0.95, 1.4, 1.3, 0.75],
    trend: none,
    event: none,
    story: 'Пик в пятницу и субботу, провал в воскресенье',
  },
  BREAD: {
    weekday: [1.05, 1.0, 1.0, 1.0, 1.1, 0.95, 0.9],
    trend: none,
    event: none,
    story: 'Стабильный спрос — модель почти ничего не должна менять',
  },
  WATER: {
    weekday: [0.9, 0.9, 0.9, 0.9, 1.0, 1.2, 1.2],
    trend: none,
    event: heatwave(1.8),
    story: 'Выходные выше; жара (дни 8–12, 29–33) ×1.8',
  },
  CHIPS: {
    weekday: [0.7, 0.7, 0.8, 0.9, 1.4, 1.5, 1.0],
    // +2% per day, capped at +50% (a product that is becoming popular)
    trend: (day) => Math.min(1.5, 1 + 0.02 * (day - 1)),
    event: none,
    story: 'Растущий тренд +2%/день (до ×1.5), пик Пт–Сб',
  },
  EGGS: {
    weekday: [1.0, 1.0, 1.0, 1.0, 1.0, 1.2, 0.8],
    trend: none,
    event: none,
    story: 'Почти ровный спрос, суббота выше',
  },
  COFFEE: {
    weekday: [1.2, 1.1, 1.1, 1.0, 0.9, 0.8, 0.9],
    // −1% per day, floored at −30% (a product falling out of fashion)
    trend: (day) => Math.max(0.7, 1 - 0.01 * (day - 1)),
    event: none,
    story: 'Падающий тренд −1%/день (до ×0.7), пик в начале недели',
  },
  BANANA: {
    weekday: [1, 1, 1, 1, 1, 1, 1],
    // Catalog under-estimates demand by 30% — a constant level shift the trend weight must find.
    trend: () => 1.3,
    event: none,
    story: 'Каталог недооценивает спрос на 30% — тренд должен вырасти до ~1.3',
  },
  ICECREAM: {
    weekday: [0.8, 0.8, 0.9, 1.0, 1.1, 1.3, 1.1],
    trend: none,
    event: heatwave(1.8),
    story: 'Выходные выше; жара ×1.8',
  },
};
