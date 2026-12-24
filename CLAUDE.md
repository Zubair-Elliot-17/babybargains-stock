## Skill routing

When the user's request matches an available skill, invoke it via the Skill tool. Route only to skills in the session's available-skills list; answer directly for quick questions or small scoped edits.

Key routing rules:
- Product ideas/brainstorming → invoke /office-hours
- Strategy/scope → invoke /plan-ceo-review
- Architecture → invoke /plan-eng-review
- Design system/plan review → invoke /design-consultation or /plan-design-review
- Full review pipeline → invoke /autoplan
- Bugs/errors → invoke /investigate
- QA/testing site behavior → invoke /qa or /qa-only
- Code review/diff check → invoke /review
- Visual polish → invoke /design-review
- Ship/deploy/PR → invoke /ship or /land-and-deploy
- Save progress → invoke /context-save
- Resume context → invoke /context-restore
- Author a backlog-ready spec/issue → invoke /spec

## Testing

- Unit/integration (vitest, real in-memory Mongo replica set): `npm test`
- Typecheck and lint: `npm run typecheck`, `npm run lint`
- E2E (Playwright): `npm run build && E2E_PROD=1 npm run test:e2e`. This is what CI runs. Under `next dev`
  (no `E2E_PROD`) the first run after file churn can loop on /login; use the production build for a clean signal.

@AGENTS.md

## Run it

Node 24. `npm install`, then `npm run db:local` (leave running), `cp .env.example .env.local`, `npm run seed`, `npm run dev`.
One test file: `npx vitest run test/ledger.test.ts`. E2E needs `npx playwright install chromium` once.
`npm run seed` drops the database named by `MONGODB_DB` (default `bb_demo`, which is also production): check `MONGODB_URI` first.

## Where things live

- `src/domain/ledger/`: stock logic. Commands (`write.ts`, `orders.ts`, `catalogue.ts`), queries (`read.ts`, `insights.ts`, `trends.ts`), the rest is pure maths.
- `src/domain/schemas.ts`: Zod is the source of truth; MongoDB validators are generated from it.
- `src/seed/`: demo data and the nightly reset. `test/world.ts`: small fixture for DB tests.

## Rules

- Stock changes only through a command run by `runCommand` (routes use `handleCommand`); never write `inventory` directly, it is a projection of `stockMovements`. Only the seed and nightly reset (`src/seed/apply.ts`) bypass this, then rebuild the projection.
- Days and time windows are UTC.
- In DB tests, empty collections with `clearDb` between cases; dropping and migrating the database is slow.
