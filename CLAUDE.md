# Project: "From Kiosk to Retail Chain" — test assignment

## Context
This is a recruiter test assignment (original brief is in Russian). The candidate picks one task
and builds a working prototype. Reviewers want to see how the candidate thinks, uses AI, works
with data and verifies results. Chosen task: **"От ларька до торговой сети"** — a game about a shop,
bookkeeping and automation.

## Requirements from the brief (must all be met)
- Any tech, AI tools, libraries and APIs are allowed; AI may be used at every stage.
- No paid access may be required to run or review the project. Free services only.
- Design, architecture and extra features are our choice, but the main flow MUST work.
- Thoughtful visual style and usability: the reviewer must understand what happened after every action.
- **Adaptation**: the system must adapt to new data / user actions (e.g. changing factor weights or
  rules). Retraining an AI model is NOT required.
- **Show which data changed the system's behaviour.** Persist adaptation parameters and provide a
  way to **reset** them.
- No keys, passwords or personal data in code or AI history. If a key is needed, document how to get
  it and where to put it; for unavailable services provide sample data and explain how to enable real requests.

## Deliverables
1. Repository link with source code.
2. Screenshots of main screens (optional live demo link).
3. README: how to run, how to test, data, logic, external services, known limitations.
   README must also explain: adaptation signals, initial parameters, update rules, limits,
   where state is stored and how to reset it, and key code/design decisions.
4. Readable AI work history (prompts + responses), in order. Claude Code sessions are stored as
   `.jsonl` files under `~/.claude/projects/` — export them at the end. Also include the planning
   chat from claude.ai.

The next interview stage may ask the candidate to demo the project and explain implementation —
so code must be understandable and every formula explainable. Prefer clear code over clever code.

## Tech stack (decided)
- Monorepo: `apps/web` (Next.js, App Router, TypeScript), `apps/api` (NestJS, TypeScript)
- PostgreSQL via Prisma (migrations + seed data)
- `docker-compose.yml` that starts db + api + web with ONE command: `docker compose up`
  (migrations and seed run automatically). This is critical — reviewers must run it easily.
- Game logic lives on the backend; frontend displays state and sends actions.
- No LLM required for the core flow. Adaptation is formula/rule based (explainable).

## Game concept
Player progresses through stages, unlocking automation as the business grows:
1. **Kiosk** — manual: buy stock from supplier, set prices, simulate a day of sales, see cash & inventory.
2. **Store** — more products, staff/rent costs, unlock auto-reorder.
3. **Chain** — multiple locations, unlock auto-pricing and consolidated reports.

Core loop per day: buy stock -> set prices -> run day -> view sales report & ledger -> adapt.
Bookkeeping: every money movement is a ledger entry (purchase, sale, rent, salary, writeoff).

## Adaptation (the most important part for reviewers)
- Demand forecast per product = base demand x weekday factor x price elasticity factor x trend weight.
- After each simulated day, compare forecast vs actual sales and update weights with a bounded
  learning rate (e.g. w = w + lr * (actual - forecast) / forecast, clamped to [min, max]).
- Stockouts and leftover/expired stock are signals too.
- Auto-reorder and auto-pricing rules use the learned weights.
- Every change is logged in an `adaptation_events` table: which product, which parameter, old value,
  new value, the data that caused it. UI shows a "Why did this change?" panel,
  e.g. "Milk forecast +20% because the last 3 Fridays sold out."
- Parameters stored in `adaptation_params`. Reset via `POST /adaptation/reset` + button in UI.
- Unit tests for AdaptationService and the sales simulation (deterministic with a seeded RNG).

## Build order (finish each before moving on)
1. Design doc: data model, formulas, adaptation rules (docs/DESIGN.md)
2. Monorepo + docker-compose + Prisma schema + seed
3. Kiosk core loop end-to-end (API + UI), fully playable
4. Adaptation service + events log + "why" panel + reset
5. Store and Chain stages with automation unlocks
6. UI polish, charts, clear feedback after every action
7. Tests, README, screenshots, AI history export

## Working style
- Explain non-obvious decisions briefly in code comments and in README.
- Keep scope tight: a polished 2-stage game beats a buggy 3-stage one.
- Never commit secrets. Use `.env.example`.
