# From Kiosk to Retail Chain («От ларька до торговой сети»)

A small business game about a shop, bookkeeping and automation. You start with a kiosk and 3 000 ₽.
Each morning you buy stock and set prices, then run the day. The system **forecasts demand and learns
from your sales**, and it explains every change it makes ("Milk: Friday factor 1.00 → 1.18, sold out on
Fridays, days 5 and 12"). As the business grows you unlock a store with auto-reorder, then a chain with
branches, auto-pricing and a consolidated report.

- **Stack:** Next.js 15 (App Router, TypeScript) · NestJS 11 · PostgreSQL 17 · Prisma 6 · Recharts
- **No paid services, no API keys, no LLM in the core flow.** Adaptation uses explainable formulas.
- UI language: Russian. Code and docs: English.
- Design doc with every formula: [docs/DESIGN.md](docs/DESIGN.md)

| Shop (morning of day 1) | Day report: forecast vs actual + what the model learned |
|---|---|
| ![shop](docs/screenshots/02-shop-filled.png) | ![report](docs/screenshots/03-day-report.png) |

| Adaptation: "Why did this change?", weights, rules, reset | Charts: is the model learning? |
|---|---|
| ![adaptation](docs/screenshots/05-adaptation-debug.png) | ![charts](docs/screenshots/06-charts.png) |

More screenshots are in [docs/screenshots/](docs/screenshots/): store with auto-reorder, ledger,
forecast breakdown tooltip, reset dialog, debug mode.

---

## 1. Run it

### With Docker (recommended): one command

```bash
docker compose up --build
```

Then open **http://localhost:3000**. The first build takes a few minutes.

`docker compose up` starts three containers:
`db` (Postgres) → `api` (applies Prisma migrations, seeds the catalog, starts NestJS on :4000) →
`web` (Next.js on :3000, proxies `/api/*` to the API).

To wipe all data: `docker compose down -v`.

### Without Docker

Requires Node 22 and a PostgreSQL database.

```bash
# API
cd apps/api
cp ../../.env.example .env          # then edit DATABASE_URL to point at your Postgres
npm install
npx prisma migrate deploy && npx prisma db seed
npm run build && npm start          # http://localhost:4000/api/health

# Web (second terminal)
cd apps/web
npm install
npm run build && npm start          # http://localhost:3000   (or: npm run dev)
```

The web app proxies `/api/*` to `API_INTERNAL_URL`, which defaults to `http://localhost:4000`.

## 2. How to play (2 minutes)

1. **Shop tab:** click **«Заполнить по рекомендации»** to fill in the suggested quantities, then
   **«▶ … открыть день»** to run the day. Hover a forecast to see what it is made of.
2. **Day report** opens automatically: forecast vs sold, sell-outs and spoilage, profit, and a list
   of what the model changed and why.
3. Repeat. After 7 days with 11 000 ₽ in cash you can upgrade to **Store** (8 products, rent + salary)
   and turn on **auto-reorder**. After 21 days you can upgrade to **Chain**: open branches and turn on auto-pricing.
4. **Adaptation tab:** explanations, current weights (click a cell to edit one by hand), learning rules
   (editable) and **reset**.
5. Tick **«Отладка: истинный спрос»** in the top bar to reveal the hidden market. The report then shows
   true demand, and the weights table shows the "correct" weekday factors, so you can check that learning
   moves in the right direction.

## 3. How to test

| What | Command | Needs |
|---|---|---|
| Unit tests (33): adaptation rules, simulation, full day engine, AdaptationService | `cd apps/api && npm test` | nothing |
| Headless 42-day simulation: prints forecast error per week and learned vs hidden weights | `cd apps/api && npm run simulate -- 42 42 STORE` | nothing |
| End-to-end API scenario: kiosk → store → chain, books balance, override, rules, reset | `cd apps/api && npm run smoke` | running API (`API=http://localhost:3000/api` to go through the web proxy) |

Main checks:

- **Determinism:** the same seed gives the same game. A seeded RNG is keyed by (seed, day, location, product).
- **Bookkeeping invariant:** `cash == 3 000 + Σ ledger.amount` after every day, upgrade and branch.
- **Learning:** in the 35-day test, forecast error in week 5 is lower than in week 1. Milk's Friday factor
  moves toward the hidden 1.4, and the chips trend rises with the hidden +2 %/day trend.
- **Adaptation never reads true demand.** It uses only forecast, sold, available and expired.
- **Reset:** every parameter returns to its initial value, rules return to defaults, and the reset itself is logged.

Manual check: start a game with seed **2024** (the seed field on the welcome screen or in the «Новая игра» dialog) and play with
«Заполнить по рекомендации». You should get the same numbers as in the screenshots.

## 4. Data

| Data | Where | Notes |
|---|---|---|
| Product catalog (8 products: cost, reference price, base demand, shelf life, elasticity) | [`apps/api/src/domain/catalog.ts`](apps/api/src/domain/catalog.ts) → `products` table via `prisma/seed.ts` | Seed is idempotent and runs on every container start |
| Stage rules (rent, salary, footfall, upgrade costs) | same file | |
| **Hidden market** (true weekday shapes, trends, heatwaves) | [`apps/api/src/domain/market.ts`](apps/api/src/domain/market.ts) | What the model must discover; shown in the UI only in debug mode |
| Game state, ledger, sales, learned params, events | PostgreSQL (`pgdata` docker volume) | Schema: [`prisma/schema.prisma`](apps/api/prisma/schema.prisma) |

The hidden market contains these stories for the model to discover:
- milk peaks on Friday and Saturday;
- chips grow +2 %/day;
- coffee declines −1 %/day;
- bananas are under-estimated by the catalog by 30 %;
- water and ice cream spike during heatwaves (days 8–12 and 29–33);
- bread is flat, a control case where the model should change little.

**External services:** none. Everything runs locally, so there are no keys or secrets to configure.

## 5. Game logic

One simulated day is a single **pure function**, `runDay(state) → output`
([`src/domain/engine.ts`](apps/api/src/domain/engine.ts)). `GameService` loads the state from Postgres, calls it
and writes the output back in one transaction. The steps, in order:

1. auto-pricing (Chain);
2. auto-reorder (Store+);
3. **freeze the forecast**;
4. generate true demand: `D = round(mean × U(0.85, 1.15))`;
5. sell first-expiring-first;
6. charge rent and salary;
7. write off expired stock;
8. **adapt the weights**;
9. advance to the next day.

**Bookkeeping:** every money movement is a row in `ledger_entries`: PURCHASE, SALE, RENT, SALARY, UPGRADE or
LOCATION_OPEN. A WRITEOFF entry moves no cash (the goods were already paid for) but records the lost
value at cost. Daily P&L = revenue − COGS − write-offs − rent − salary.

## 6. Adaptation

### Forecast

```
F = base_demand × weekday[dow] × (price / ref_price)^(−elasticity) × trend × footfall
                  ^^^^^^^^^^^^ learned                                ^^^^^ learned
```

### Signals: what data changes the system's behaviour

| Signal (observable only) | Affects | Rule |
|---|---|---|
| Sales vs forecast, `r = (A − F) / F` | `trend`, `weekday[dow]` | `w ← clamp(w + lr·r)` |
| **Sell-out** (`sold == available`): demand is censored | demand estimate `A = max(sold × 1.15, F)` → never lowers the forecast; `safety` +0.05; `markup` +0.05 | |
| **Spoilage** (expired units) | `safety` −0.05; `markup` −0.05 | |
| Low sell-through (< 50 %) | `markup` −0.05 (only while auto-pricing is on) | |
| Manual edit of a weight or rule | that weight or rule | logged as `USER` |
| Opening a branch | branch weights copied from the main store | logged as `TRANSFER` |

### Initial parameters and limits

| Parameter | Per | Initial | Bounds | Learning rate |
|---|---|---|---|---|
| `TREND` | location × product | 1.00 | [0.5, 2.0] | `lrTrend` = 0.10 |
| `WEEKDAY_0..6` | location × product | 1.00 | [0.5, 2.0] | `lrWeekday` = 0.25 |
| `SAFETY` (order-up-to multiplier) | location × product | 1.20 | [1.0, 1.8] | step 0.05 |
| `MARKUP` (price = cost × markup) | location × product | ref_price / cost | [1.15, 3.0] | step 0.05 |

Further limits:
- **error clamp** ±50 %, so one freak day can't wreck the model;
- **dead-band** ±5 %: smaller errors are noise and change nothing, so every change that happens is meaningful;
- **stockout uplift** ×1.15.

These seven rules are stored in `adaptation_config` and can be edited in the UI. Each edit is logged.

The trend weight updates every day, so it gets a small rate and follows slow level changes. Each weekday
factor gets only one data point per week, so it gets a larger rate and learns the weekly shape in 3–4 weeks.

### Where state lives and how to reset it

- **Learned params:** table `adaptation_params`. Each row stores `value`, `initialValue`, `min`, `max` and `updatedDay`.
- **Rules:** table `adaptation_config`.
- **Change log:** table `adaptation_events`. Each event records the parameter, old and new value, source,
  rule, the **evidence** (forecast, sold, available, stock-out, expired, error) and a human-readable message.
- **Reset:** the «Сбросить всю адаптацию» button, or ⟲ on a single product, or
  `POST /api/games/:id/adaptation/reset` with an optional `{ productId?, locationId? }` body.
  Params return to `initialValue`; a full reset also restores the default rules. The history is **kept**
  and the reset is logged. The "Why?" panel only summarises events after the last reset.
- To wipe everything: `docker compose down -v`.

### Where you can see which data changed the behaviour

- **Day report → «Чему модель научилась за этот день»:** every change made that day with its reason.
- **Adaptation → «Почему изменилось?»:** the net change per weight since the last reset, the days that
  caused it, and the raw numbers (e.g. `day 12: forecast 6.7, sold 9/9 (all)`).
- **Forecast tooltip:** which factor (learned or fixed) makes up today's number.
- **Charts → forecast accuracy:** the error falls as the weights converge. Its floor is about 8–10 %, because demand is ±15 % random.

## 7. API (prefix `/api`)

| Method & path | Purpose |
|---|---|
| `GET /health` | Health check |
| `POST /games` `{seed?}` · `GET /games/current` · `GET /games/:id` | Create a game or read its full state (includes forecast + breakdown + suggested qty) |
| `GET /games/:id/forecast` | Today's forecast per product with factor breakdown |
| `POST /games/:id/purchases` `{locationId, items[]}` | Buy stock |
| `PUT /games/:id/prices` `{locationId, prices[]}` | Set prices |
| `POST /games/:id/days/run` | Simulate a day → day report (+ notices) |
| `GET /games/:id/days/:day` | Past day report |
| `GET /games/:id/ledger?day&type&locationId` | Ledger with totals |
| `GET /games/:id/reports/summary` | Daily series for charts + per-location totals |
| `POST /games/:id/upgrade` · `POST /games/:id/locations` · `PATCH /games/:id/automation` | Stage upgrade, open branch, toggle automation |
| `GET /games/:id/adaptation/params` · `PATCH …/params/:paramId {value}` | Weights; manual override (clamped, logged) |
| `GET/PATCH /games/:id/adaptation/config` | Learning rules |
| `GET /games/:id/adaptation/events` · `GET …/explanations` | Raw change log; grouped "why" |
| `POST /games/:id/adaptation/reset` `{productId?, locationId?}` | Reset |
| `GET /games/truth` | Hidden market (debug toggle only) |

Errors come back as `{ statusCode, message }` with a readable Russian message, which the UI shows as a toast.

## 8. Architecture and key decisions

```
apps/api/src/
  domain/            ← all game rules, pure TypeScript, no framework, no DB (unit-tested)
    catalog.ts         products, stages, constants
    market.ts          hidden "true" demand
    forecast.ts        F = Π factors; suggested order
    simulation.ts      seeded demand, FEFO selling, expiry
    adaptation.ts      learning rules → list of changes with reasons
    engine.ts          runDay(): the whole day pipeline
  game/ report/ adaptation/   ← NestJS services: load → call domain → persist
  controllers.ts, dto.ts      ← thin HTTP layer + validation
  prisma/            schema, migrations, seed
  scripts/           simulate.ts (balance/learning check), smoke.ts (E2E)
apps/web/            Next.js single page with tabs; components/ per tab
docs/                DESIGN.md, screenshots
```

- **The domain layer is pure.** The whole day is one function, so it is unit-tested and was used for balancing
  (`npm run simulate`) before any UI existed. The services are thin I/O.
- **Hidden market vs learned model.** Without a ground truth the model doesn't know, "adaptation" would only be
  decoration. The debug mode lets a reviewer verify learning against that truth.
- **Censored demand on sell-outs** is handled explicitly, because a naive learner would conclude that
  "we sold 6, so demand is 6" after under-stocking, and would spiral down.
- **Bounded, additive updates + dead-band + clamps:** simple enough to explain, stable, and every
  change is logged with the evidence that caused it.
- **Money is stored as Int** (whole roubles). Every movement is a ledger entry, and an invariant test checks the books balance.
- **Working-capital rule for upgrades** came out of a real failure found by the smoke test (see DESIGN.md §3.1).
- **Optimistic lock on running a day,** so a double click can't simulate the same day twice.
- **Pinned mature majors** (Nest 11, Prisma 6, Next 15, TS 5.9) rather than the newest majors, to lower the risk
  that the project fails to run on a reviewer's machine.

## 9. Known limitations

- Price elasticity and footfall are known constants and are not learned. Estimating elasticity from data
  is confounded by the player's own price changes.
- Trend and weekday factors both absorb the same error. This works well in practice (see the simulation),
  but it is not a statistically exact decomposition. Heatwaves are partly mis-attributed to the trend and then unlearned.
- A sell-out is inferred as `sold == available`, so if demand exactly equals stock it is also counted as a
  sell-out. The 15 % uplift is a heuristic.
- No supplier lead time, bulk discounts or taxes. There is one player per game and no auth. All games are
  stored, and the UI opens the most recent one.
- The UI is desktop-first. It works on narrow screens, but tables scroll horizontally.

## 10. AI usage

The project was built with Claude Code: design doc → domain logic with tests → API → UI → automated UI
run-through with screenshots. AI work history (prompts and responses, in order) is in `docs/ai-history/`.

Claude Code sessions are exported from the raw `.jsonl` logs with:

```bash
node tools/export-ai-history.mjs ~/.claude/projects/<project>/<session>.jsonl > docs/ai-history/claude-code.md
```

The exporter drops injected system context and redacts e-mail addresses, so no personal data is published.
