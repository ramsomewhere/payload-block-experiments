# Verification report

The verification suite exercises the optimized Next.js server, PostgreSQL 17 and independent Chromium profiles. The fixtures cover global administrators, tenant administrators and editors isolated by tenant. The commands are listed in the [integration guide](docs/integration.md#run-verification).

| Scenario | Observed behavior |
| --- | --- |
| Official Website (local 0.2.0 verification) | The packaged installer runs twice against Website from Payload 3.96.0. Next.js 16.4.6 builds with MongoDB 8 on a replica set. Chromium creates a test from a CTA, previews B and checks assignment across the homepage and a slug, consented measurement, the dashboard and the released winner. |
| Dashboard | Two tenants have distinct records. Search, status filters, links and access checks are exercised. Past page runs link to read-only results. |
| Create from an existing block | In Chromium, an editor cancels one creation, confirms the next, edits B twice in the same session and verifies both saves through the API. The existing public page retains its content while the editor works on the draft. |
| Assign and reuse | A page contains two independent experiments and a child page contains two placements of one of them. Two browser profiles receive different variants and retain their assignments on reload and Next.js link navigation. |
| Block support and context | The example renders text, a populated article relationship and a generic booking CTA using page context. A test adds a fourth block and checks its native variant and fallback schemas plus the host renderer. |
| SSR, weights, cache and preview | Tests check 10,000 visitor IDs, all four pairs of variants, the first visitor cookie, initial HTML, hydration, private caching and an RSC prefetch. Authenticated preview displays the requested variant. Anonymous preview is rejected. |
| Measurement | One consenting visitor sees two placements and clicks a booking link. The admin displays **1 visitor, 2 exposures, 1 conversion and a 50.0% rate**. Reloading preserves the counts. |
| Finish | After B wins, a visitor previously assigned A sees B on both pages. Concurrent requests with different winners produce one success and one conflict. Replaying the successful request preserves the end time. |
| Detach | Detaching creates a new row ID in the draft. The edited copy publishes independently. A second placement remains linked and the experiment retains its counts. |
| Permissions | REST tests cover scope changes, finishing, duplication and selection across tenants. An editor can work with experiments inside their tenant; an editor in another tenant cannot read, modify or place them. |
| Page experiments | The test creates a native page variant and selects it using the shared visitor cookie. Chromium verifies its heading, the winning block, the public URL and the original canonical URL. |
| Editorial routes | Browser tests use both entry points: creating from a block and inserting **A/B Experiment** from the native selector. They cover saving, preview, activation, page publication, finishing and detaching. |
| Retry and rollback | Concurrent creation requests resolve to the same experiment. A different editor’s document lock causes the page update to fail and rolls back the experiment creation. Retrying after releasing the lock succeeds. |
| Migration | A second database starts with the baseline schema and an existing published page. After the plugin migrations, a public Payload read verifies the row ID, type and content. |

Verification covers generated types and the import map, TypeScript, unit tests, Playwright scenarios, a migration rehearsal and the production build. The test environment supplied a loopback interface to Next.js when the system restricted interface enumeration.

## 0.3.0 checks

- A real PostgreSQL migration rehearsal creates, rolls back and reapplies the new schema, preserving the existing published page. A MongoDB replica set checks first-assignment deduplication, the analytics queue and full-page server goals.
- Chromium schedules a block and a page run. A separate worker advances its test clock, starts traffic, then pauses it without choosing a winner. Other cases check permissions, changes to a scheduled definition, missed windows and retries.
- The statistics test distinguishes a server assignment from a visible exposure, checks consent and tenant isolation, opens the calculator and inspects the scripts served to visitors. The optimized demo reports 106 kB initial public JavaScript, rounded by Next.js.
- The demo form credits a full-page business goal once. A repeated submission leaves the count unchanged. Provider contract tests use simulated GA4 and PostHog responses. Live property reporting requires destination credentials.
- The mathematical tests cover planning fixtures, sequential bounds, unequal allocation, quality warnings and repeated looks over seeded simulated traffic. See [assumptions](docs/advanced-statistics.md).

## Extended experiments and analytics

- Two independent exposures followed by one successful demo form submission on another page produced one credited conversion in each experiment. Separate PostgreSQL checks exercised the window, latest qualifying placement, event replay, consent withdrawal, tenant boundaries and rejection of a browser-originated business conversion.
- Chromium opened both saved variants side by side in an authenticated admin session, switched to a desktop viewport and read placement metrics. A rollback changed the live block and preserved the original winner and counts.
- Two tests could reserve opposite halves of a group. Reserving the occupied half returned a conflict. Returning visitors assigned to either the original or variant page receive baseline block content when page-test exclusion is enabled.
- The outbox test forced an unavailable destination, advanced the retry clock in an isolated database, and ran two workers against a local HTTP receiver. Distinct Segment-format messages arrived, with stable message IDs, variant IDs and the existing anonymous analytics identity. A subsequent flush claimed zero records.
- A rehearsal applied the incremental and page-run migrations against legacy data and verified the published page. The generic-scope migration is intentionally irreversible because it removes legacy location values and converts goal enums to text.
- In the earlier demo form benchmark, Next.js reported **106 kB** of First Load JS for the public route (rounded). The route-specific chunk grew from **1.17 to 1.43 kB** with the demo form. Middleware grew from **34.6 to 34.8 kB**. A regression test resolves ten placements spanning two experiments with one batch read. These checks measure bundle sizes and loader calls; production latency and load capacity depend on the host.

Segment ingestion and Mixpanel reporting in a real workspace, host consent integration and a deployment CDN require host verification. The demo measures booking-link clicks and persisted demo requests. A completed reservation requires a completion event from the reservation system.

## Distribution checks

`yarn test:package` creates an archive, installs it and its host peers in a temporary project outside the workspace, and compiles a TypeScript consumer against all public entry points. It imports the server entries with Node's ESM loader and checks the shipped client directives, CSS and file allowlist. The demo generates its Payload import map using the package's exported admin components.
