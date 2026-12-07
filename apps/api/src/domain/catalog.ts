/**
 * Static game data: product catalog and stage rules (docs/DESIGN.md §3).
 * The product catalog is written to the DB by prisma/seed.ts; stage rules stay in code.
 */

export type StageId = 'KIOSK' | 'STORE' | 'CHAIN';
export const STAGE_ORDER: StageId[] = ['KIOSK', 'STORE', 'CHAIN'];

export interface ProductSeed {
  id: string;
  name: string;
  unit: string;
  unitCost: number;
  refPrice: number;
  baseDemand: number;
  shelfLifeDays: number;
  elasticity: number;
  unlockStage: StageId;
  sortOrder: number;
}

export const PRODUCTS: ProductSeed[] = [
  { id: 'MILK', name: 'Молоко', unit: 'шт', unitCost: 60, refPrice: 89, baseDemand: 12, shelfLifeDays: 3, elasticity: 1.2, unlockStage: 'KIOSK', sortOrder: 1 },
  { id: 'BREAD', name: 'Хлеб', unit: 'шт', unitCost: 30, refPrice: 49, baseDemand: 15, shelfLifeDays: 2, elasticity: 1.0, unlockStage: 'KIOSK', sortOrder: 2 },
  { id: 'WATER', name: 'Вода', unit: 'шт', unitCost: 25, refPrice: 59, baseDemand: 8, shelfLifeDays: 365, elasticity: 1.5, unlockStage: 'KIOSK', sortOrder: 3 },
  { id: 'CHIPS', name: 'Чипсы', unit: 'шт', unitCost: 70, refPrice: 129, baseDemand: 6, shelfLifeDays: 180, elasticity: 1.8, unlockStage: 'KIOSK', sortOrder: 4 },
  { id: 'EGGS', name: 'Яйца (10 шт)', unit: 'уп', unitCost: 80, refPrice: 119, baseDemand: 8, shelfLifeDays: 14, elasticity: 1.1, unlockStage: 'STORE', sortOrder: 5 },
  { id: 'COFFEE', name: 'Кофе', unit: 'шт', unitCost: 250, refPrice: 399, baseDemand: 4, shelfLifeDays: 365, elasticity: 1.6, unlockStage: 'STORE', sortOrder: 6 },
  { id: 'BANANA', name: 'Бананы (кг)', unit: 'кг', unitCost: 90, refPrice: 139, baseDemand: 7, shelfLifeDays: 4, elasticity: 1.4, unlockStage: 'STORE', sortOrder: 7 },
  { id: 'ICECREAM', name: 'Мороженое', unit: 'шт', unitCost: 40, refPrice: 79, baseDemand: 6, shelfLifeDays: 60, elasticity: 2.0, unlockStage: 'STORE', sortOrder: 8 },
];

export interface StageRules {
  title: string;
  /** Rent and salary applied to every location in this stage. */
  rentPerDay: number;
  salaryPerDay: number;
  /** Footfall of the main location in this stage (a bigger shop attracts more customers). */
  mainFootfall: number;
  mainLocationName: string;
  /**
   * Requirements to move to the NEXT stage (null for the last stage).
   * `workingCapital` must remain in cash AFTER paying `cost`: a bigger shop needs more stock every
   * day, and without this reserve the first days after an upgrade spiral into bankruptcy.
   */
  upgrade: { minDaysPlayed: number; cost: number; workingCapital: number } | null;
  unlocks: string[];
}

export const STAGES: Record<StageId, StageRules> = {
  KIOSK: {
    title: 'Ларёк',
    rentPerDay: 400,
    salaryPerDay: 0,
    mainFootfall: 1.0,
    mainLocationName: 'Ларёк у остановки',
    upgrade: { minDaysPlayed: 7, cost: 5000, workingCapital: 6000 },
    unlocks: ['Ручная закупка и цены', 'Подсказка прогноза спроса'],
  },
  STORE: {
    title: 'Магазин',
    rentPerDay: 900,
    salaryPerDay: 600,
    mainFootfall: 1.5,
    mainLocationName: 'Магазин «У дома»',
    upgrade: { minDaysPlayed: 21, cost: 20000, workingCapital: 10000 },
    unlocks: ['8 товаров', 'Автозаказ по прогнозу'],
  },
  CHAIN: {
    title: 'Сеть',
    rentPerDay: 900,
    salaryPerDay: 600,
    mainFootfall: 1.5,
    mainLocationName: 'Магазин «У дома»',
    upgrade: null,
    unlocks: ['Филиалы', 'Автоценообразование', 'Сводный отчёт'],
  },
};

// Balanced with scripts/simulate.ts: a sensible kiosk earns ~6–7k ₽/week, a store ~20k ₽/week.
export const START_CASH = 3000;
export const BRANCH_OPEN_COST = 20000;
/** Cash that must remain after opening a branch (its first days of stock). */
export const BRANCH_WORKING_CAPITAL = 8000;
export const MAX_LOCATIONS = 3;
/** Footfall of branches #2 and #3 (a quieter and a busier neighbourhood). */
export const BRANCH_FOOTFALL = [0.8, 1.25];

export function stageIndex(stage: StageId): number {
  return STAGE_ORDER.indexOf(stage);
}

export function productsForStage(stage: StageId): ProductSeed[] {
  return PRODUCTS.filter((p) => stageIndex(p.unlockStage) <= stageIndex(stage));
}

export const WEEKDAY_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
export const WEEKDAY_LONG = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];

/** Day 1 is a Monday. Returns 0 = Mon … 6 = Sun. */
export function dowOf(day: number): number {
  return (((day - 1) % 7) + 7) % 7;
}
