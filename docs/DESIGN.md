# Design: "From Kiosk to Retail Chain"

Status: **implemented**. The numbers below are final. They were balanced with
`npm run simulate` in `apps/api`. Changes made during implementation are marked **[impl]**.

---

## 1. Goals and non-goals

**Goals**
- A playable loop: buy stock → set prices → run a day → read the report and ledger → adapt.
- A demand forecast that **visibly learns** from sales data, with every change logged and explained
  ("Why did this change?"), persisted in Postgres and resettable.
- Deterministic simulation (seeded RNG) so tests and demos can be reproduced.
- Every formula should be simple enough to explain at an interview from memory.

**Non-goals**
- No LLM or ML model. Adaptation uses bounded, rule-based weight updates.
- No auth or multiplayer. There is one player per game, and several games can exist (tests use this).
- No real accounting standards. Bookkeeping is a cash ledger plus a simple daily P&L.

---

## 2. Core idea: hidden market vs. learned model

Adaptation only means something if the system starts out **not** knowing the truth. So there are
two separate models:

| | **Market (truth)** | **Forecast model (belief)** |
|---|---|---|
| Lives in | `apps/api/src/simulation/market.ts` (constants, hidden from the UI) | `adaptation_params` table |
| Weekday pattern | product-specific, e.g. milk Fri ×1.4 | starts at 1.0 for every day |
| Trend / events | e.g. chips +2 %/day (capped), heatwave days 8–14 boosts water ×1.8 | `trend` weight starts at 1.0 |
| Noise | seeded uniform ±15 % | none |
| Price elasticity, footfall | known constants | **same** constants (not learned, see §9) |

The forecast starts out "flat" and has to discover the weekday pattern, the trend and the events
from observed sales. A debug toggle in the UI ("show true demand") lets a reviewer check that the
learned weights move toward the hidden values.

---

## 3. Game rules

### 3.1 Stages

| Stage | Locations | Products | Fixed costs / day | Footfall | Unlocks | To reach this stage |
|---|---|---|---|---|---|---|
| **KIOSK** | 1 | 4 | rent 400 | 1.0 | manual buying and pricing; forecast **hint** and suggested qty | start with 3 000 ₽ |
| **STORE** | 1 (upgraded) | 8 | rent 900, salary 600 | 1.5 | **auto-reorder** toggle | ≥ 7 days played; pay 5 000, **keep 6 000** |
| **CHAIN** | up to 3 | 8 | per location: rent 900, salary 600 | branches 0.8 / 1.25 | **auto-pricing**, branches, consolidated report | ≥ 21 days played; pay 20 000, **keep 10 000** |

Opening a branch costs 20 000 ₽ and requires another **8 000 ₽** left in cash afterwards.

**[impl] Working capital.** The first playtest (the API smoke test) went bankrupt immediately after
upgrading. The upgrade emptied the cash box, but a store needs about 8 000 ₽ of stock every day.
Auto-reorder then spent the last rouble, rent pushed cash below zero, and the next day was worse. Two fixes:
upgrades and branches now require a working-capital reserve on top of their price, and auto-reorder
never spends today's rent and salary (§5.2).

Upgrades are an explicit player action, not automatic, so the player sees when and why each one
happens. All three stages are implemented.

### 3.2 Products (seed)

| SKU | Name | Unit cost | Ref. price | Base demand/day | Shelf life (days) | Elasticity e | Stage |
|---|---|---|---|---|---|---|---|
| MILK | Milk | 60 | 89 | 12 | 3 | 1.2 | KIOSK |
| BREAD | Bread | 30 | 49 | 15 | 2 | 1.0 | KIOSK |
| WATER | Water | 25 | 59 | 8 | 365 | 1.5 | KIOSK |
| CHIPS | Chips | 70 | 129 | 6 | 180 | 1.8 | KIOSK |
| EGGS | Eggs (10) | 80 | 119 | 8 | 14 | 1.1 | STORE |
| COFFEE | Coffee | 250 | 399 | 4 | 365 | 1.6 | STORE |
| BANANA | Bananas (kg) | 90 | 139 | 7 | 4 | 1.4 | STORE |
| ICECREAM | Ice cream | 40 | 79 | 6 | 60 | 2.0 | STORE |

Money is stored as **integer whole currency units** (`Int`), so there are no floating-point money bugs.
Weights and forecasts are `Float`.

### 3.3 Time
- `day` starts at 1. Day 1 is a Monday: `dow = (day − 1) mod 7` (0 = Mon … 6 = Sun).
- Supplier delivery is instant: stock bought "today" is on the shelf today. Lead times are left out
  on purpose so the loop stays readable.
- A batch bought on day `d` can be sold through day `d + shelfLife − 1` and is written off at the
  end of that day. Bread (2 days) bought on Monday can be sold on Monday and Tuesday.

### 3.4 Run-day pipeline (one transaction per day)

For each open location, in this order:

1. **Auto-reorder** (if enabled): buy up to the target level (§5.2). Writes a `PURCHASE` ledger entry.
2. **Auto-pricing** (if enabled): `price = round(unitCost × markup)` (§5.3).
3. **Forecast snapshot**: compute `F` per product with the current weights and store it in
   `sales_records`, so the forecast is frozen *before* the outcome is known.
4. **True demand**: `D` from the hidden market plus seeded noise (§4.2).
5. **Sell FEFO** (first-expiring, first-out) from stock batches: `sold = min(D, available)`.
   Writes `SALE` (revenue) and records COGS.
6. **Fixed costs**: `RENT` and `SALARY` ledger entries.
7. **Expiry**: batches with `expiresOnDay ≤ day` are removed. Writes `WRITEOFF` (lost value at cost).
8. **Adaptation**: update weights from the *observable* signals and write `adaptation_events` (§5).
9. `day += 1`, check upgrade eligibility, and return a **DayReport** to the UI.

**Bankruptcy:** if cash < 0 after step 6, the game enters a `BANKRUPT` state. The UI offers
"New game". (Simpler than credit lines.)

---

## 4. Demand formulas

### 4.1 Forecast (what the system believes)

```
F(l, p, d) = B_p × W_{l,p}[dow(d)] × P_p(price) × T_{l,p} × L_l

P_p(price) = (price / refPrice_p) ^ (−e_p)        // price elasticity factor
```

| Symbol | Meaning | Source | Initial |
|---|---|---|---|
| `B_p` | base daily demand | product catalog | table §3.2 |
| `W_{l,p}[k]` | weekday factor, k = 0..6 | **learned** (`adaptation_params`) | 1.0 |
| `T_{l,p}` | trend / level weight | **learned** | 1.0 |
| `P_p` | price factor; price at ref price gives 1.0, 10 % above gives ≈0.89 for e = 1.2 | formula | — |
| `L_l` | location footfall | location row | 1.0 kiosk/store; 0.8–1.3 chain branches |

The UI shows `F` with its **breakdown**, e.g.
`12 base × 1.38 Fri × 0.95 price × 1.06 trend × 1.0 = 16.7 → 17`,
so the player can see which factor moves the number.

### 4.2 True demand (hidden market)

```
D = max(0, round( B_p × W*_p[dow] × P_p(price) × T*_p(d) × E*_p(d) × L_l × N ))
N ~ Uniform(0.85, 1.15), RNG = mulberry32(hash(game.seed, day, locationId, productId))
```
`W*`, `T*` (deterministic trend curve) and `E*` (event multipliers such as a heatwave) are constants in
`market.ts`. Seeding per (day, location, product) makes results independent of iteration order.

---

## 5. Adaptation rules

All rules use only **observable** data (forecast, units sold, units available, units expired).
They never look at true demand `D`, because a real shop cannot see it either.

Definitions for one (location, product, day):
- `available` = units on the shelf before sales
- `stockout` = `available > 0 AND sold == available` (we ran out, so true demand ≥ sold)
- `expired` = units written off at end of day

### 5.1 Demand weights (trend + weekday)

```
if stockout:  A = max(sold × 1.15, F)     // censored data: demand was at least what we sold
else:         A = sold

if F < 0.5 or available == 0:  skip        // no information
r = clamp((A − F) / F, −0.5, +0.5)         // relative error, outliers capped
if |r| < 0.05:  skip                        // dead-band: forecast was good enough

T      ← clamp(T      + lr_T × r, 0.5, 2.0)     lr_T = 0.10
W[dow] ← clamp(W[dow] + lr_W × r, 0.5, 2.0)     lr_W = 0.25
```

Why it is built this way:
- **Additive update `w + lr × r`** is the rule from the brief. Because the weights stay close to 1.0, it
  behaves almost the same as a multiplicative update and is easier to explain.
- **Two learning rates.** The trend weight sees every day, so it uses a small rate and follows slow level
  changes. A weekday factor sees one data point a week, so it uses a larger rate and learns the weekly
  shape in about 3–4 weeks.
- **Stockout = censored observation.** A sell-out never *lowers* the forecast. It raises it by assuming
  about 15 % unmet demand. This produces the CLAUDE.md example: "Milk Friday forecast +20 % because the
  last 3 Fridays sold out."
- **Clamp on `r` and on the weights.** One freak day cannot wreck the model, and weights cannot run away.
- **Dead-band.** Noise of ±15 % would otherwise produce a stream of tiny updates. Because of the dead-band,
  every change that is applied is meaningful and gets **logged** (no silent changes).

### 5.2 Safety factor S (driven by stockouts and spoilage) → auto-reorder

```
stockout and no expiry:  S ← clamp(S + 0.05, 1.0, 1.8)
expiry and no stockout:  S ← clamp(S − 0.05, 1.0, 1.8)
both or neither:         no change
initial S = 1.2

Auto-reorder target:  target = ceil(F_today × S)
order = max(0, target − on_hand)
budget = cash − today's rent and salary          [impl]
```
If the orders cost more than `budget`, they are all scaled down proportionally and the day report says so. In KIOSK the
same `ceil(F × S)` is shown as a **suggested quantity** next to the manual buy field, so adaptation
is useful from day 1.

### 5.3 Markup M (auto-pricing, CHAIN only, updated only while auto-pricing is on)

```
stockout:                       M ← clamp(M + 0.05, 1.15, 3.0)   // demand exceeds supply → raise price
expired > 0 or sold/available < 0.5:  M ← clamp(M − 0.05, 1.15, 3.0)   // overstock → discount
initial M = refPrice / unitCost
price = round(unitCost × M)
```
The forecast reacts to the new price automatically through `P_p`.

### 5.4 Other sources of change
- **Manual override:** the player can edit any weight in the UI (`source = USER`). This covers the brief's
  "changing factor weights or rules".
- **Rule config:** learning rates, the dead-band and the stockout uplift live in `adaptation_config`
  and can be edited through the API/UI. Each edit is logged as an event (`source = USER`).
- **New location (CHAIN):** a new branch copies its weights from the first location
  (`source = TRANSFER`), so it starts out "experienced". Logged.
- **Reset:** every param goes back to `initialValue` and the config goes back to defaults
  (`source = RESET`). Events are **kept** so the history stays auditable. The UI hides events
  older than the last reset by default.

### 5.5 Explanations ("Why did this change?")
Each event stores `evidence` JSON:
`{ day, dow, forecast, sold, available, stockout, expired, price, r, rule }`.
The explanations endpoint groups recent events by (product, param) and builds sentences from
templates, for example:

> **Milk · Friday factor 1.00 → 1.38 (+38 %)** — sold out on Fridays day 5, 12, 19
> (sold 14/14, 17/17, 18/18 vs forecast 12.0, 13.8, 16.1).

Templates are plain string builders. No LLM is involved.

---

## 6. Data model (Prisma, abridged)

Each model maps to a snake_case table with `@@map` (`Game` → `games`, `AdaptationParam` → `adaptation_params`,
`AdaptationEvent` → `adaptation_events`, …). The `@@map` lines are omitted below for brevity.

```prisma
enum Stage        { KIOSK STORE CHAIN }
enum GameStatus   { ACTIVE BANKRUPT }
enum LedgerType   { PURCHASE SALE RENT SALARY WRITEOFF UPGRADE LOCATION_OPEN }
enum ParamKey     { TREND WEEKDAY_0 WEEKDAY_1 WEEKDAY_2 WEEKDAY_3 WEEKDAY_4 WEEKDAY_5 WEEKDAY_6 SAFETY MARKUP }
enum EventSource  { SALES USER RESET TRANSFER }

model Game {
  id           String     @id @default(cuid())
  seed         Int
  stage        Stage      @default(KIOSK)
  status       GameStatus @default(ACTIVE)
  day          Int        @default(1)          // next day to be simulated
  cash         Int
  autoReorder  Boolean    @default(false)
  autoPricing  Boolean    @default(false)
  createdAt    DateTime   @default(now())
  locations    Location[]
  config       AdaptationConfig?
}

model Product {                                 // global catalog (seed)
  id            String @id                      // SKU, e.g. "MILK"
  name          String
  unitCost      Int
  refPrice      Int
  baseDemand    Float
  shelfLifeDays Int
  elasticity    Float
  unlockStage   Stage
}

model Location {
  id          String  @id @default(cuid())
  gameId      String
  name        String
  footfall    Float   @default(1.0)
  rentPerDay  Int
  salaryPerDay Int
  openedOnDay Int
  listings    Listing[]
}

model Listing {                                 // a product sold at a location
  locationId  String
  productId   String
  price       Int
  @@id([locationId, productId])
}

model StockBatch {                              // FIFO + expiry
  id           String @id @default(cuid())
  locationId   String
  productId    String
  qty          Int
  unitCost     Int
  receivedDay  Int
  expiresOnDay Int
}

model SalesRecord {                             // one row per location × product × day
  id         String @id @default(cuid())
  gameId     String
  locationId String
  productId  String
  day        Int
  price      Int
  forecast   Float      // frozen before simulation
  available  Int
  sold       Int
  trueDemand Int        // stored for the debug view and tests only; never read by adaptation
  stockout   Boolean
  expired    Int
  revenue    Int
  cogs       Int
  @@unique([locationId, productId, day])
}

model LedgerEntry {
  id          String     @id @default(cuid())
  gameId      String
  locationId  String?
  day         Int
  type        LedgerType
  amount      Int        // signed cash change (purchase −, sale +); 0 for WRITEOFF
  costValue   Int?       // WRITEOFF: inventory value lost at cost
  productId   String?
  qty         Int?
  memo        String
}

model AdaptationParam {
  id           String   @id @default(cuid())
  gameId       String
  locationId   String
  productId    String
  key          ParamKey
  value        Float
  initialValue Float
  min          Float
  max          Float
  updatedDay   Int?
  @@unique([locationId, productId, key])
}

model AdaptationEvent {
  id         String      @id @default(cuid())
  gameId     String
  day        Int
  locationId String?
  productId  String?
  key        String       // ParamKey or config field name
  oldValue   Float?
  newValue   Float?
  source     EventSource
  rule       String       // e.g. "forecast_error", "stockout_uplift", "expiry"
  evidence   Json
  message    String       // pre-rendered human sentence
  createdAt  DateTime     @default(now())
  @@index([gameId, day])
}

model AdaptationConfig {                        // the "rules", editable and resettable
  gameId          String @id
  lrTrend         Float  @default(0.10)
  lrWeekday       Float  @default(0.25)
  deadBand        Float  @default(0.05)
  errorClamp      Float  @default(0.5)
  stockoutUplift  Float  @default(1.15)
  safetyStep      Float  @default(0.05)
  markupStep      Float  @default(0.05)
}
```

**Where state lives:** everything is in Postgres (docker volume `pgdata`). The hidden market lives in
code. Resetting adaptation means `POST …/adaptation/reset`. Wiping everything means
`docker compose down -v`.

---

## 7. API (NestJS, JSON, prefix `/api`)

| Method & path | Purpose |
|---|---|
| `POST /games` `{seed?}` | Start a new game (KIOSK, 1 location, 4 listings, initial params) |
| `GET /games/current` | Latest active game (the UI opens this) |
| `GET /games/:id` | Full state: stage, day, cash, locations, stock, prices, automation flags, upgrade eligibility |
| `GET /games/:id/forecast?locationId=` | Next-day forecast per product **with factor breakdown** and suggested order qty |
| `POST /games/:id/purchases` `{locationId, items:[{productId, qty}]}` | Buy stock (validates cash) |
| `PUT /games/:id/prices` `{locationId, prices:[{productId, price}]}` | Set prices |
| `POST /games/:id/days/run` | Simulate one day → **DayReport** (per-product forecast vs sold, stockouts, expiry, ledger entries, adaptation events, notices) |
| `GET /games/:id/days/:day` | A past DayReport |
| `GET /games/:id/ledger?day=&type=&locationId=` | Ledger entries |
| `GET /games/:id/reports/summary` | Time series for charts (cash, revenue, profit, forecast error) per location and consolidated |
| `POST /games/:id/upgrade` | Move to the next stage if eligible |
| `POST /games/:id/locations` `{name}` | CHAIN: open a branch (copies weights) |
| `PATCH /games/:id/automation` `{autoReorder?, autoPricing?}` | Toggle unlocked automation |
| `GET /games/:id/adaptation/params?locationId=&productId=` | Current weights with initial values and bounds |
| `PATCH /games/:id/adaptation/params/:paramId` `{value}` | Manual override (clamped, logged) |
| `GET /games/:id/adaptation/config` / `PATCH` | Read or edit rules (learning rates etc.) |
| `GET /games/:id/adaptation/events?productId=&sinceDay=` | Raw change log |
| `GET /games/:id/adaptation/explanations` | Grouped "Why did this change?" sentences |
| `POST /games/:id/adaptation/reset` `{locationId?, productId?}` | Reset params (all or scoped) and config, then log RESET |

Errors use NestJS `HttpException` with a human-readable `message`, which the UI shows as a toast.
Request bodies are validated with `class-validator` DTOs.

---

## 8. UI (Next.js) — screens

1. **Shop** (main): one row per product with stock, price input, forecast (with breakdown tooltip),
   suggested qty and a buy input. A big **"Run day"** button.
2. **Day report** (opens after every run): what sold, forecast vs actual, stockouts and expiry flagged,
   cash Δ, and "the model changed 3 things today → see why".
3. **Ledger**: a filterable table with daily P&L totals.
4. **Adaptation**: a weights table (initial → current, mini sparkline), the "Why did this change?" feed,
   rule config, and a **Reset** button with a confirmation.
5. **Reports** (charts): cash over time and forecast error over time. A falling error line is the visual
   proof that learning works.

---

## 9. Known simplifications (to state in README)
- Elasticity and footfall are known constants and are not learned. Estimating elasticity from data
  is confounded by the player's own price changes, which is out of scope.
- Trend and weekday factors both absorb the same error. With the small `lr_T` and the bounds this
  converges well in practice, but it is not a statistically exact decomposition.
- No supplier lead time, no bulk discounts, no taxes.
- Stockouts are inferred only as `sold == available`. The 15 % uplift is a heuristic.

## 10. Testing plan
- **Unit:** `AdaptationService` (each rule: dead-band, clamp, stockout censoring, bounds, reset),
  `ForecastService` (breakdown math), `SimulationService` (same seed gives same output; FIFO; expiry).
- **Convergence test:** run 35 simulated days with a fixed seed and assert that the milk Friday weight
  ends up closer to the hidden 1.4 than it started, and that mean |forecast error| in week 5 is lower
  than in week 1.
- **E2E smoke (API):** new game → buy → run day → report contains ledger and events → reset.

---

## 11. Decisions taken
1. **UI language:** Russian UI text (the brief and the reviewers are Russian-speaking). Code, comments
   and docs are in English.
2. **Currency:** whole roubles (₽), stored as `Int`.
3. **Reset route:** game-scoped, `POST /api/games/:id/adaptation/reset`, like every other route.
4. **Chain stage:** implemented (branches with transferred weights, auto-pricing, consolidated report).
5. **[impl] The day pipeline is one pure function** (`src/domain/engine.ts`). The NestJS service only
   loads state, calls it and saves the result in one transaction. This made it possible to unit-test
   the full loop and to balance the game in memory (`npm run simulate`).
6. **[impl] Concurrency:** running a day uses an optimistic lock (`UPDATE … WHERE day = expected`), so a
   double click cannot simulate the same day twice.
