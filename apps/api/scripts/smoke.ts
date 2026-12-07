/**
 * End-to-end smoke test against a RUNNING API (docker compose up, or npm run start).
 *
 *   npm run smoke                      # default http://localhost:4000/api
 *   API=http://localhost:3000/api npm run smoke   # through the Next.js proxy
 *
 * Plays a full scenario: kiosk → store (auto-reorder) → chain (branch, auto-pricing),
 * checks the bookkeeping invariant, explanations, manual override, rule edit and reset.
 */
const API = process.env.API ?? 'http://localhost:4000/api';
const START_CASH = 3000;

async function call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(json)}`);
  return json as T;
}

function check(cond: unknown, msg: string) {
  if (!cond) throw new Error('FAILED: ' + msg);
  console.log('  ✓ ' + msg);
}

async function booksBalance(id: string) {
  const [state, ledger] = await Promise.all([call('GET', `/games/${id}`), call('GET', `/games/${id}/ledger`)]);
  const sum = ledger.entries.reduce((s: number, e: any) => s + e.amount, 0);
  return state.cash === START_CASH + sum;
}

/** Buy the suggested quantity for every product at every location (a "sensible" manual player). */
async function buySuggested(id: string) {
  const s = await call('GET', `/games/${id}`);
  for (const loc of s.locations) {
    const items = loc.items.filter((i: any) => i.suggestedQty > 0).map((i: any) => ({ productId: i.productId, qty: i.suggestedQty }));
    const cost = loc.items.reduce((t: number, i: any) => t + i.suggestedQty * i.unitCost, 0);
    if (items.length && cost <= s.cash) await call('POST', `/games/${id}/purchases`, { locationId: loc.id, items });
  }
}

async function main() {
  console.log(`Smoke test against ${API}`);
  await call('GET', '/health');

  let s = await call('POST', '/games', { seed: 42 });
  const id = s.id;
  check(s.stage === 'KIOSK' && s.day === 1 && s.cash === START_CASH, 'new game starts as a kiosk on day 1 with 3000 ₽');
  check(s.locations[0].items.length === 4 && s.locations[0].items.every((i: any) => i.forecast > 0), 'kiosk has 4 products with a forecast');

  // Errors are human-readable
  const err = await call('POST', `/games/${id}/purchases`, { locationId: s.locations[0].id, items: [{ productId: 'MILK', qty: 1000 }] }).catch((e) => e.message);
  check(String(err).includes('Не хватает денег'), 'buying more than you can afford is rejected with a clear message');

  // Kiosk: 8 manual days
  for (let d = 0; d < 8; d++) {
    await buySuggested(id);
    const report = await call('POST', `/games/${id}/days/run`);
    if (d === 0) check(report.locations[0].records.length === 4 && Array.isArray(report.ledger), 'day report contains per-product results and ledger entries');
  }
  check(await booksBalance(id), 'books balance: cash == start + Σ ledger');

  const params = await call('GET', `/games/${id}/adaptation/params?productId=MILK`);
  check(params.length === 1 && Object.keys(params[0].params).length === 10, 'milk has 10 learned params (trend, 7 weekdays, safety, markup)');
  const expl = await call('GET', `/games/${id}/adaptation/explanations`);
  check(expl.length > 0 && expl[0].summary.length > 10, `"why" panel has explanations, e.g. "${expl[0]?.summary}"`);

  // Upgrade to store (may need a couple more days of cash)
  for (let i = 0; i < 10 && !(await call('GET', `/games/${id}`)).upgrade?.eligible; i++) {
    await buySuggested(id);
    await call('POST', `/games/${id}/days/run`);
  }
  s = await call('POST', `/games/${id}/upgrade`);
  check(s.stage === 'STORE' && s.locations[0].items.length === 8, 'upgraded to store with 8 products');
  s = await call('PATCH', `/games/${id}/automation`, { autoReorder: true });
  check(s.autoReorder, 'auto-reorder enabled');

  for (let i = 0; i < 40 && !(await call('GET', `/games/${id}`)).upgrade?.eligible; i++) await call('POST', `/games/${id}/days/run`);
  s = await call('POST', `/games/${id}/upgrade`);
  check(s.stage === 'CHAIN', `reached chain stage on day ${s.day}`);
  for (let i = 0; i < 20 && !(await call('GET', `/games/${id}`)).branch?.canOpen; i++) await call('POST', `/games/${id}/days/run`);
  s = await call('POST', `/games/${id}/locations`, {});
  check(s.locations.length === 2, 'opened a branch (weights transferred)');
  s = await call('PATCH', `/games/${id}/automation`, { autoPricing: true });
  const run = await call('POST', `/games/${id}/days/run`);
  check(run.locations.length === 2, 'a day runs across both locations');
  check(await booksBalance(id), 'books still balance after upgrades, branch and automation');

  // Manual override + rule edit + reset
  const milk = (await call('GET', `/games/${id}/adaptation/params?productId=MILK`))[0];
  await call('PATCH', `/games/${id}/adaptation/params/${milk.params.TREND.id}`, { value: 5 });
  const after = (await call('GET', `/games/${id}/adaptation/params?productId=MILK`))[0];
  check(after.params.TREND.value === 2, 'manual override is clamped to the bound (5 → 2.0)');
  await call('PATCH', `/games/${id}/adaptation/config`, { lrWeekday: 0.4 });
  const reset = await call('POST', `/games/${id}/adaptation/reset`, {});
  check(reset.paramsReset > 0 && reset.rulesReset, `reset restored ${reset.paramsReset} params and the rules`);
  const cfg = await call('GET', `/games/${id}/adaptation/config`);
  check(cfg.rules.lrWeekday === 0.25, 'rules back to defaults');
  const all = await call('GET', `/games/${id}/adaptation/params`);
  check(all.every((r: any) => Object.values(r.params).every((p: any) => p.value === p.initialValue)), 'every param equals its initial value after reset');
  check((await call('GET', `/games/${id}/adaptation/explanations`)).length === 0, 'explanations start fresh after reset');
  const events = await call('GET', `/games/${id}/adaptation/events?limit=5`);
  check(events[0].source === 'RESET', 'reset itself is logged as an event (history kept)');

  const summary = await call('GET', `/games/${id}/reports/summary`);
  const first = summary.days.slice(0, 7).filter((d: any) => d.trueError != null);
  const last = summary.days.slice(-14, -7).filter((d: any) => d.trueError != null);
  const avg = (xs: any[]) => xs.reduce((a, d) => a + d.trueError, 0) / xs.length;
  console.log(`  ℹ forecast error vs true demand: week 1 ≈ ${avg(first).toFixed(1)}%, late game ≈ ${avg(last).toFixed(1)}%`);
  console.log(`\nAll good. Game ${id}, day ${s.day}.`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
