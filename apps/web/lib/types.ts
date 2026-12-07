/** Shapes of API responses (mirrors apps/api services). */

export interface Factors {
  base: number;
  weekday: number;
  price: number;
  trend: number;
  footfall: number;
}

export interface Item {
  productId: string;
  name: string;
  unit: string;
  unitCost: number;
  refPrice: number;
  elasticity: number;
  shelfLifeDays: number;
  price: number;
  onHand: number;
  expiringToday: number;
  batches: Array<{ qty: number; expiresOnDay: number }>;
  forecast: number;
  factors: Factors;
  safety: number;
  markup: number;
  suggestedQty: number;
}

export interface LocationState {
  id: string;
  name: string;
  footfall: number;
  rentPerDay: number;
  salaryPerDay: number;
  openedOnDay: number;
  items: Item[];
}

export interface GameState {
  id: string;
  seed: number;
  stage: 'KIOSK' | 'STORE' | 'CHAIN';
  stageTitle: string;
  stageUnlocks: string[];
  status: 'ACTIVE' | 'BANKRUPT';
  day: number;
  daysPlayed: number;
  dow: number;
  weekdayName: string;
  cash: number;
  autoReorder: boolean;
  autoPricing: boolean;
  canAutoReorder: boolean;
  canAutoPricing: boolean;
  upgrade: null | {
    stage: string;
    title: string;
    cost: number;
    workingCapital: number;
    cashNeeded: number;
    minDaysPlayed: number;
    unlocks: string[];
    eligible: boolean;
    missing: string[];
  };
  branch: null | { cost: number; workingCapital: number; cashNeeded: number; canOpen: boolean; missing: string[]; max: number; count: number };
  fixedCostsPerDay: number;
  locations: LocationState[];
}

export interface SalesRecord {
  id: string;
  locationId: string;
  productId: string;
  productName: string;
  day: number;
  price: number;
  forecast: number;
  forecastBreakdown: Factors;
  available: number;
  sold: number;
  trueDemand: number;
  stockout: boolean;
  expired: number;
  revenue: number;
  cogs: number;
  error: number | null;
}

export type LedgerType = 'PURCHASE' | 'SALE' | 'RENT' | 'SALARY' | 'WRITEOFF' | 'UPGRADE' | 'LOCATION_OPEN';

export interface LedgerEntry {
  id: string;
  locationId: string | null;
  day: number;
  type: LedgerType;
  amount: number;
  costValue: number | null;
  productId: string | null;
  qty: number | null;
  memo: string;
}

export interface AdaptationEvent {
  id: string;
  day: number;
  locationId: string | null;
  productId: string | null;
  productName?: string | null;
  key: string;
  oldValue: number | null;
  newValue: number | null;
  source: 'SALES' | 'USER' | 'RESET' | 'TRANSFER';
  rule: string;
  evidence: any;
  message: string;
  createdAt: string;
}

export interface DayReport {
  day: number;
  dow: number;
  weekdayName: string;
  heatwave: boolean;
  cashStart: number;
  cashEnd: number;
  cashDelta: number;
  totals: {
    revenue: number;
    cogs: number;
    writeoffCost: number;
    fixedCosts: number;
    netProfit: number;
    purchases: number;
    soldUnits: number;
    stockouts: number;
    expiredUnits: number;
  };
  locations: Array<{
    locationId: string;
    name: string;
    records: SalesRecord[];
    revenue: number;
    cogs: number;
    grossProfit: number;
    writeoffCost: number;
    fixedCosts: number;
    netProfit: number;
    purchases: number;
  }>;
  ledger: LedgerEntry[];
  adaptationEvents: AdaptationEvent[];
  notices?: string[];
  priceChanges?: Array<{ locationId: string; productId: string; oldPrice: number; newPrice: number }>;
}

export interface ParamCell {
  id: string;
  value: number;
  initialValue: number;
  min: number;
  max: number;
  updatedDay: number | null;
}

export interface ParamRow {
  locationId: string;
  locationName: string;
  productId: string;
  productName: string;
  truth: { weekday: number[]; story: string } | null;
  params: Record<string, ParamCell>;
}

export interface Explanation {
  locationId: string;
  productId: string;
  key: string;
  title: string;
  from: number;
  to: number;
  changePct: number;
  count: number;
  lastDay: number;
  summary: string;
  lastMessage: string;
  evidence: Array<{ day: number; forecast: number; sold: number; available: number; stockout: boolean; expired: number }>;
}

export interface Rules {
  lrTrend: number;
  lrWeekday: number;
  deadBand: number;
  errorClamp: number;
  stockoutUplift: number;
  safetyStep: number;
  markupStep: number;
}

export interface ConfigResponse {
  rules: Rules;
  defaults: Rules;
  limits: Record<keyof Rules, { min: number; max: number; label: string }>;
}

export interface Summary {
  days: Array<{
    day: number;
    dow: number;
    cash: number;
    revenue: number;
    netProfit: number;
    writeoff: number;
    stockouts: number;
    observedError: number | null;
    trueError: number | null;
    paramChanges: number;
  }>;
  perLocation: Array<{
    locationId: string;
    name: string;
    openedOnDay: number;
    revenue: number;
    cogs: number;
    writeoff: number;
    fixed: number;
    netProfit: number;
    soldUnits: number;
    stockouts: number;
  }>;
  cash: number;
}
