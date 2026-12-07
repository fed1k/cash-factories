/**
 * Headless simulation: plays N days with auto-reorder (a "sensible player") and prints how the
 * forecast error falls and where the learned weights end up vs the hidden market.
 *
 *   npm run simulate -- [days=42] [seed=42] [stage=KIOSK|STORE]
 *
 * Used to balance the numbers and to demonstrate that adaptation works without the UI/DB.
 */
import { productsForStage, STAGES, StageId, START_CASH, WEEKDAY_SHORT } from '../src/domain/catalog';
import { DEFAULT_RULES, initialMarkup, PARAM_BOUNDS } from '../src/domain/adaptation';
import { EngineLocation, EngineState, PARAM_KEYS, runDay, Weights } from '../src/domain/engine';
import { MARKET } from '../src/domain/market';

const days = Number(process.argv[2] ?? 42);
const seed = Number(process.argv[3] ?? 42);
const stage = (process.argv[4] ?? 'KIOSK') as StageId;

const products = productsForStage(stage);
const rules = STAGES[stage];

function initialWeights(refPrice: number, unitCost: number): Weights {
  const w = {} as Weights;
  for (const k of PARAM_KEYS) w[k] = k === 'SAFETY' ? PARAM_BOUNDS.SAFETY.initial : k === 'MARKUP' ? initialMarkup(refPrice, unitCost) : 1;
  return w;
}

const loc: EngineLocation = {
  id: 'L1',
  name: rules.mainLocationName,
  footfall: rules.mainFootfall,
  rentPerDay: rules.rentPerDay,
  salaryPerDay: rules.salaryPerDay,
  prices: Object.fromEntries(products.map((p) => [p.id, p.refPrice])),
  stock: {},
  weights: Object.fromEntries(products.map((p) => [p.id, initialWeights(p.refPrice, p.unitCost)])),
};

let state: EngineState = {
  seed,
  day: 1,
  cash: START_CASH,
  autoReorder: true,
  autoPricing: false,
  rules: DEFAULT_RULES,
  products: Object.fromEntries(products.map((p) => [p.id, p])),
  locations: [loc],
};

const weekly: Array<{ absErr: number; n: number; profit: number; stockouts: number; expired: number }> = [];
for (let d = 1; d <= days; d++) {
  const out = runDay(state);
  const wk = Math.floor((d - 1) / 7);
  weekly[wk] ??= { absErr: 0, n: 0, profit: 0, stockouts: 0, expired: 0 };
  for (const r of out.records) {
    // Error vs TRUE demand — only the simulator can compute this; the model never sees it.
    weekly[wk].absErr += Math.abs(r.forecast - r.trueDemand) / Math.max(1, r.trueDemand);
    weekly[wk].n++;
    weekly[wk].stockouts += r.stockout ? 1 : 0;
    weekly[wk].expired += r.expired;
  }
  weekly[wk].profit += out.cashAfter - out.cashBefore;
  state = { ...state, day: d + 1, cash: out.cashAfter, locations: out.locations };
  if (out.bankrupt) {
    console.log(`BANKRUPT on day ${d}`);
    break;
  }
}

console.log(`\n== ${stage}, seed ${seed}, ${days} days, final cash ${state.cash} ₽ ==`);
console.log('week | MAPE vs true demand | cash Δ | stockouts | expired units');
weekly.forEach((w, i) =>
  console.log(`  ${i + 1}  |       ${(100 * w.absErr / w.n).toFixed(1).padStart(5)}%       | ${String(w.profit).padStart(6)} | ${String(w.stockouts).padStart(9)} | ${w.expired}`),
);

console.log('\nLearned vs hidden weekday shape (learned weekday × trend, normalized to mean 1):');
for (const p of products) {
  const w = state.locations[0].weights[p.id];
  const learned = [0, 1, 2, 3, 4, 5, 6].map((d) => w[`WEEKDAY_${d}` as keyof Weights]);
  const mean = learned.reduce((a, b) => a + b, 0) / 7;
  const truth = MARKET[p.id].weekday;
  console.log(`  ${p.id.padEnd(8)} trend=${w.TREND.toFixed(2)} safety=${w.SAFETY.toFixed(2)}`);
  console.log(`     learned: ${learned.map((x, i) => `${WEEKDAY_SHORT[i]} ${(x / mean).toFixed(2)}`).join('  ')}`);
  console.log(`     truth:   ${truth.map((x, i) => `${WEEKDAY_SHORT[i]} ${x.toFixed(2)}`).join('  ')}`);
}
