# Native page experiment runs

A page experiment run is an immutable traffic allocation over the original page
and its published variants. Each run snapshots variant IDs, page IDs, paths,
weights, control, scope, goal and attribution window. A new run ID creates a
fresh deterministic assignment namespace. Pausing serves the control, resuming
preserves the original assignment, and finishing releases the selected winner.

## Implemented capabilities

- Native Payload Admin panel to start, pause, resume and finish a run.
- Editable attribution window from 1 to 90 days (default 7).
- Private PostgreSQL run and observation collections with authorized lifecycle
  endpoints and transactional enrollment/edit guards.
- HMAC-signed, visitor-bound tickets; consent-aware exposures after the page
  becomes visible; deduplicated click conversions after a recorded exposure.
- Results for exposures, unique visitors, conversions, conversion rate, absolute
  and relative lift, and exploratory pointwise 95% confidence intervals.
- Optional inline or queued forwarding through the same analytics adapter and
  worker used by block experiments. PostgreSQL reporting works without an
  external analytics account.

Only click goals are supported at present. A completed purchase, booking or
form submission must be reported by a trusted server-side integration; a
browser click is not proof of business success. Confidence intervals are
exploratory and are not adjusted for repeated looks or multiple comparisons.
Existing FocusReactive assignments require a deliberate restart or migration.

## Opt-in persistence API

The exported `pageExperimentRuns(options)` plugin registers a hidden,
default-deny `page-experiment-runs` collection. Register it after
`pageExperiments(options)` in a disposable integration host, generate types,
review and apply a migration. The demo now includes opt-in run-aware routing, a Payload Admin panel for starting/pausing/resuming/finishing runs, and results. It remains disabled by default; do not enable it in production until the migration and end-to-end tests pass.

- `POST /api/page-runs/start`: body `{root, goal, windowDays?, variants: [{pageID, weight}]}`. `windowDays` defaults to 7 and must be 1–90.
  The control must be included. Weights are finite non-negative percentages summing to 100; zero-weight control traffic is allowed, but at least one alternative must receive traffic.
  IDs and paths come from authorized published documents, not supplied URLs.
- `GET /api/page-runs/:id`: returns the snapshot and integer revision.
- `POST /api/page-runs/:id/transition`: body `{revision, type, winner?}`.
  Types are pause, resume and finish. Finishing requires an enrolled winner.
  Stale revisions return 409. All lifecycle writes use the host transaction lock.

Enrollment uses a relationship field and the existing advisory lock, preventing
overlapping live runs and edits or deletes of enrolled pages while active or
paused. This conservative policy also blocks draft changes. The newest run for a root overrides publication-driven allocation when enabled. A finished run serves the chosen published winner; a missing or scope-mismatched winner falls back to the control. A lifecycle write invalidates the original route after the transaction commits. Historical access currently requires the original page to remain published and authorized. Storage shape, unit and browser lifecycle/measurement tests are included. The opt-in CI migration rehearsal and full end-to-end run remain release gates.


## Test opt-in delivery in a disposable database

Use a separate checkout and a fresh PostgreSQL database. Keep the same
environment for generation, migration, seed, build and server:

```sh
export ENABLE_PAGE_EXPERIMENT_RUNS=1
# Set DATABASE_URL, PAYLOAD_SECRET, DEMO_PASSWORD and NEXT_PUBLIC_SERVER_URL
# as documented in the integration guide; never target production.
yarn install --frozen-lockfile
yarn generate:types
yarn generate:importmap
# Review migrations/20261209_000001_page_experiment_runs.ts before proceeding.
yarn migrate
yarn seed
yarn build
yarn start -p 3100
```

In another terminal with the same environment:

```sh
yarn test:e2e --grep 'persisted page run measures consented exposures and clicks'
```

The opt-in test exercises start, duplicate-run rejection, edit locks, stale
revision rejection, pause/resume, winner delivery, and direct variant URL
isolation. CI enables the feature and runs the full integration scenario. A passing generated-schema check, migration rehearsal and browser test are release gates. Generated files may differ with the flag enabled.

Routing reads the latest stored run per original and validates current
published page IDs, scopes and parent relationships. Public routing data
contains only the delivery projection, not the goal or full page documents.
Active and paused pages and finished winner routes remain private/no-store;
ordinary pages retain the existing ISR path. An active run with a missing
member fails closed to the control. The active run context is distinct from
the trusted alternate-page rewrite, so paused/finished runs do not suppress
block experiments merely because a winner is displayed. The current one-second
middleware snapshot and 60-second origin cache fallback remain; coordinate
cache invalidation across replicas and purge any previously cached CDN HTML/RSC.

Run measurement, attribution, statistics and admin controls are implemented in the sections below; integration verification remains a release gate.


## Page-run measurement

The optional store also registers a private `page-run-observations` ledger.
Server rendering issues an HMAC-signed ticket bound to the run, assigned
variant, page ID, optional tenant, goal, visitor pseudonym and an expiry bounded by the configured 1–90-day attribution window.
The client sends an exposure only after the page becomes visible and analytics
consent is present. A matching `data-ab-goal` click sends one conversion, but
only after a recorded exposure and within the run's attribution window (default
7 days, configurable from 1 to 90). PostgreSQL uniqueness plus a transaction
advisory lock deduplicates each visitor/run exposure and conversion across
replicas. Results return exposures, unique visitors, conversions, converted
visitors and the existing exploratory statistical summary.

Page runs currently accept click goals only. Business goals are rejected until
a trusted server-side success callback is implemented; do not use a client click
as a proxy for a completed business transaction. Events are stopped once a run
is paused or finished. There is no late-conversion credit after the transition.
PostgreSQL provides the internal results even when no external analytics adapter is configured. No Segment or Mixpanel credentials are needed. The ledger is separate from block observations, so page and block experiments
can each record a conversion for the same click when both are eligible. If an
analytics adapter is configured, page-run events use the same inline or queued
delivery contract as block events; the existing analytics worker flushes both
ledgers and uses the event key as the destination idempotency key.

CI sets `ENABLE_PAGE_EXPERIMENT_RUNS=1`, generates Payload types, applies the
new `20261209_000001_page_experiment_runs` migration, and runs the opt-in
Playwright test for consent, exposure, conversion, pause/resume and winner
release. The default local configuration leaves the feature disabled. Before
enabling in another host, review and apply the migration, regenerate types,
and ensure `options.visitor` and `options.consent` match the middleware cookie
and consent policy.
