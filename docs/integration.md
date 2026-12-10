# A/B testing with Payload CMS, Next.js and PostgreSQL

Run independent A/B tests inside a Payload page layout. Editors can turn an existing block into an experiment, reuse it on other pages, choose one winner for every placement, and detach an individual placement as a regular block. The repository includes a TypeScript plugin, a working Payload Admin and Next.js App Router demo, PostgreSQL migrations and regression tests.

For the editorial workflow, see the [editor guide](../EDITOR-GUIDE.md). For the tested scenarios and scope, see the [verification report](../VERIFICATION.md).

## Run the demo

The verified stack is Node 22.23.5, Yarn Classic 1.22.22, Payload 3.94.2, Next.js 15.4.11, React 19.1.10 and PostgreSQL 17.12. Start with an empty development database. The seed script creates five demo accounts using the password you provide.

```sh
nvm use
corepack enable
export DATABASE_URL='postgresql://username:password@localhost:5432/ab_demo'
export PAYLOAD_SECRET="$(openssl rand -hex 32)"
export DEMO_PASSWORD="$(openssl rand -hex 16)"
export NEXT_PUBLIC_SERVER_URL='http://localhost:3100'
yarn install --frozen-lockfile
yarn migrate
yarn seed
yarn dev -p 3100
```

Sign in at `/admin` with `admin@example.test` and the value of `DEMO_PASSWORD`. The public example is at `/demo`, with a child page at `/demo/sub`. Keep the environment variables available for subsequent commands and restarts. To run the optimized app, use `yarn build` followed by `yarn start -p 3100`.

## Integrate the plugin

1. Run `npm install payload-block-experiments` in your Payload app. See the [installation guide](../README.md#installation) for the tested versions and local tarball option. The demo resolves the same public exports through a Yarn workspace.
2. Register `blockExperiments(options)` in `payload.config.ts`. See `example/model.ts` for the block registry, access rules and PostgreSQL transaction lock. Supply a draft-enabled page collection and the name of its top-level blocks field. Use the same registry as the layout. The example batches all distinct experiment reads per layout. Variants and fallbacks use the registered block definitions and the plugin adds editorial actions to page rows.
3. The package registers its admin components by public import path. Override `components.row` and `components.panel` for custom components. Generate types, the import map and a migration for your host project. Its schema depends on the host's blocks, relationships and collections. The demo migrations belong to the example database.
4. Use `withBlockVisitor` on personalized requests. For a route that can render without request-specific data, skip the helper or pass `{ personalized: false }`. Keep the host's authentication, redirects and other routing rules. In the Server Component, call `renderLayout` with the page ID, visitor and renderer you use for regular blocks. The renderer does not need scope arguments; the selected experiment carries its optional tenant scope. The optional `preload` callback receives the selected blocks before rendering.
5. Implement `loadMany(ids)` or `load(id)` with the host’s public or authenticated preview access. Omit unavailable documents from a batch, or return `null` from the single-document loader. The example uses the Local API with `overrideAccess: false`. Supply `invalidate` to refresh any additional host caches. The transition endpoint calls it after the transaction commits.
6. Register goals you can observe. The booking link uses `data-ab-goal="booking-click"`. Connect the client consent check and the independent server check to the same host preference. To forward observations to an existing analytics system, implement `analytics.record(event)`. The callback receives accepted observations after the PostgreSQL write and provides a stable `eventID` for deduplication. The admin reads from the local ledger. The example worker retries pending deliveries. See the Segment integration below.

```sh
yarn generate:types
yarn generate:importmap
yarn migrate:create add_block_experiments
```

### Tenant scope, access and transactions

An experiment has a stable collection ID. Variants and placements each have their own IDs. The server maintains the derived `abUses` relationship so it can find placements in current publications and working drafts. Shared edits require access to the experiment’s scope and the pages that use it.

Tenant scope is optional. For a single-tenant app, omit `scopeOf`; the plugin does not add a Tenant field to the experiment form and the global experiment collection uses the default or host-provided access functions. For a multi-tenant app, provide `scopeOf(page) => ({ tenant: page.tenant })`. The Tenant field is optional and the default relationship selector shows experiments for that tenant plus explicitly unscoped global experiments. The plugin has no business-specific scope fields. If your host has a different scope model, implement `selectionFilter` and enforce the same boundary in `canManage`, `canManagePage` and `canPlace`.

Single-tenant hosts can omit `manageAccess`, `readAccess`, `canManage`, `canManagePage` and `canPlace`. The defaults allow authenticated users to manage experiments, subject to host page access, and anonymous users to read deliverable experiments only. Override these defaults for finer editorial permissions. Hosts that provide `scopeOf` must also provide all five authorization callbacks; optional page plugins require `canManagePage` when scoped. Use `canPlace` for page-specific block compatibility. The optional `selectionFilter` customizes the relationship selector. Editorial commands propagate the user, transaction and Payload access controls. Privileged operations are used internally to find hidden references and to write accepted measurements. Creating or detaching a placement checks the saved draft revision and Payload’s document lock.

The example uses PostgreSQL transaction-scoped advisory locks. Editorial writes are serialized. Measurements take a shared lock relative to editorial changes and lock an observation key to deduplicate concurrent writes across app instances. Retest the adapter against your database configuration when changing its version.

### Conversion goals

Register goals once in `options.goals`; editors select one of those goals for each experiment. The `goal` field is text-backed, so adding an application-specific goal does not require changing a Postgres enum or creating an admin record.

```ts
goals: [
  { value: 'primary-cta', label: 'Primary CTA clicked', source: 'click' },
  { value: 'signup-completed', label: 'Signup completed', source: 'business' },
]
```

For a click goal, add `data-ab-goal="primary-cta"` to the element. For a business goal, call `recordBusinessGoal(req, options, { goal, eventID, occurredAt, tenant })` only after the server confirms the action. The `tenant` property is optional. A browser click must never be used as proof of a completed purchase, signup or booking.

### Assignment and measurement

A random first-party functional cookie identifies the browser. On the first request, middleware passes the same ID to SSR and the outgoing cookie. Weighted selection uses SHA-256 over the experiment and visitor IDs. Weights remain fixed after activation, including during a pause. The client hydrates the server’s selection. Exposure requires consent plus visibility or direct interaction with the goal. SSR, prefetch and editor preview do not record exposures.

Creating from an existing block stores its content as a fallback in the page draft. Once published, the placement can serve that fallback while the experiment is a draft or its reference is unavailable. Reusing an experiment captures its first variant as the fallback. Pausing serves the first variant. Finishing serves the winner on subsequent loads. An open tab reflects the change on reload or navigation. Measurement stores an HMAC pseudonym. The signed observation ticket binds the visitor, variant, placement, page, optional tenant and goal, and expires after 24 hours.

### Native page-level A/B authoring

Full-page tests are optional and independent of block tests. Add `pageExperiments(options)` before `blockExperiments(options)` only when you want native page variants. Register `pageExperimentRuns(options)` between them when immutable runs, page-level metrics and the admin run controls are also required. The included demo enables run persistence with `ENABLE_PAGE_EXPERIMENT_RUNS=1`; host applications can omit both page plugins and use only block experiments. The host page collection is still required for block experiments and must support drafts. The native plugin reuses the existing `_abVariantOf` relationship and `_abPassPercentage` numeric field. The demo keeps the old manifest global as hidden storage with reads and writes disabled. This preserves existing data.

Open a saved original page in the admin and select **Create page variant**. The variant starts as a draft with zero traffic. Edit it using the regular page fields, set a percentage, and publish it. The panel lists saved and live allocation separately; the original receives the remainder. To stop serving a variant, publish it with zero weight. Review all other variants before changing weights. The server validates scope, original relationships, total published allocation and deletion of referenced originals while holding an editorial transaction lock.

The legacy field identifiers and the `/_ab/duplicate` route originated in [FocusReactive’s A/B Testing Plugin 2.11.1](https://github.com/focusreactive/payload-plugins/tree/53b0fad4f4ce2288e53b23b1fb1e62c812d65466/packages/payload-plugin-ab), published under the [MIT license](https://github.com/focusreactive/payload-plugins/blob/53b0fad4f4ce2288e53b23b1fb1e62c812d65466/LICENSE). This plugin implements the authoring and routing behavior locally.

Delivery uses `selectPageVariant` and `resolveBlockVisitor` with a manifest derived from published PostgreSQL rows. Restart active experiments deliberately at cutover because legacy assignment cookies do not carry over. Page weight changes can reassign visitors. For immutable runs, add `pageExperimentRuns(options)` after `pageExperiments(options)` and before `blockExperiments(options)`. This snapshots the traffic allocation and goal, provides start/pause/resume/finish controls in the Page experiment runs panel, and records consented visible-page exposures plus click conversions in a separate PostgreSQL ledger. Editors can choose a 1–90-day attribution window and review visitor counts, conversion rates and exploratory confidence intervals. Internal reporting works without an external analytics account; the shared worker can optionally forward events to Segment/Mixpanel. Business goals still require a trusted server-side success adapter. See the [page-run guide](page-experiment-runs.md) for the migration and release gates.

Document variants resolve their canonical URL from the original page slug. The example invalidates both original and variant paths following REST writes. Host applications must provide equivalent invalidation and protect internal routes. Regenerate Payload types and the admin import map, then inspect a migration diff and rehearse against a copy of the old schema before deployment.

### Caching public pages

Keep request-specific APIs such as `headers()`, `cookies()` and `searchParams` out of the shared route. The example uses a public ISR route and an internal dynamic rewrite for block experiments, native page tests, previews and campaign capture. The ISR renderer receives no visitor identity and can render the control even if a recently activated experiment is briefly missing from the routing manifest. The private route issues the visitor cookie when necessary and returns `private, no-store` for both HTML and RSC. Existing calls to `withBlockVisitor` keep their private policy unless the integration explicitly opts into the public path.

The example middleware shares a one-second routing snapshot per isolate. The origin stores the PostgreSQL-derived manifest in the Next.js Data Cache. The origin builds page variant entries from published page relationships and traffic percentages. Its entries cover published active placements and published page variants that belong to the same tenant as their parent. A routing refresh failure uses private rendering. Payload REST writes invalidate the manifest and the affected public paths after the write returns successfully. Experiment changes resolve the published usage paths within the experiment's tenant. The 60-second revalidation interval covers changes made through an out-of-band Local API. The demo's slugs are globally unique. On a deployment that reuses paths across tenant hosts, include the resolved tenant in the manifest, route cache keys and invalidation keys.

For multiple Next.js instances, coordinate the Data Cache, ISR and tag invalidations across instances. At the CDN, honor `private, no-store` and Next.js `Vary`. Preserve the `RSC` request header, router prefetch headers and the `_rsc` cache-key query parameter. Include the tenant host and preserve query parameters used for previews and campaign capture. Purge the old public HTML and RSC entries when an experiment activates if it must take effect before the CDN's previous public TTL expires. See [Next.js self-hosting](https://nextjs.org/docs/15/pages/guides/self-hosting) and [App Router CDN caching](https://nextjs.org/docs/app/guides/cdn-caching).

See the [local cache benchmark](benchmark-cache.md) for the production-build comparison.

## Run verification

```sh
yarn typecheck
yarn test
yarn playwright install chromium
# Start the seeded app at NEXT_PUBLIC_SERVER_URL before running Playwright.
yarn test:e2e
# Use a separate, empty PostgreSQL database for each migration rehearsal.
MIGRATION_TEST_DATABASE_URL='postgresql://username:password@localhost:5432/ab_migration_test' yarn test:migration
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to run an existing Chromium executable. Browser tests use uniquely named pages. The migration test leaves the upgraded data available for inspection.

- `tests/core.test.ts` covers assignment, all four combinations for two A/B tests, state transitions, IDs, recursion, copying, tickets and registration of a future block.
- `tests/runtime.spec.ts` exercises the server, PostgreSQL, REST endpoints, independent browsers, HTML, hydration, navigation, consent, attribution, results, access, concurrency, winners, detachment and page variants.
- `tests/editor.spec.ts` uses Chromium to edit native fields, publish a page, preview variants and check the public URL.
- `tests/migration.ts` applies the baseline, inserts a published page and verifies its row ID and content after the plugin migrations.

The example covers one top-level layout and one content language. Test nested layouts, localization, a third-party consent platform and CDN rules against your host configuration.

For the analytics integration tests, run the browser suite against a freshly seeded, dedicated test database with a dummy `SEGMENT_WRITE_KEY` configured on the **test server**, and leave the delivery worker stopped. Then run `AB_DELIVERY_TEST=1 yarn test:analytics` against the same database. This test intentionally reschedules pending rows and sends them to a local receiver. Use a fresh database for each repeat.

## Cross-page business goals

Register an explicit goal with `{ value: 'demo-requested', label: 'Demo request submitted', source: 'business' }`. Call the server-only `recordBusinessGoal(req, options, { goal, eventID, occurredAt, tenant })` from the successful business operation, using the original occurrence time and stable source event ID. The tenant is optional for single-tenant hosts. See [the working Payload collection hook](../example/demo-requests.ts). A browser click cannot submit a business conversion to the observation endpoint. The example supports the same consenting browser across pages. For callbacks from another system, the host must resolve the original visitor, consent and optional tenant scope through a trusted integration.

Attribution uses one credit per visitor/experiment/placement. For each matching active experiment, the most recently first-exposed placement inside its window gets credit. Timestamp ties use ledger order. Page totals and experiment totals count distinct visitors independently in PostgreSQL. Finished experiments stop accumulating conversions and exposures. Exclusion groups partition a tenant deterministically into two disjoint halves, independently of rollout and variant assignment. Set `renderLayout({ audience: { device, locale, campaign, pageExperiment }, ... })` with server-resolved context. See the example middleware for a single manifest read covering the original bucket as well as variant rewrites.

## Optional external analytics adapters

PostgreSQL is the source of truth for measurement, attribution, reports and statistical estimates. Omit `options.analytics` to run entirely self-hosted. No external account, SDK, API key, network destination or delivery worker is required. When an adapter is configured, it receives accepted observations after storage; destination failures do not invalidate internal results.

The provider-neutral public `AnalyticsAdapter` contract implements `record(event): Promise<void>`.

```ts
import type { AnalyticsAdapter } from 'payload-block-experiments'

const analytics: AnalyticsAdapter = {
  delivery: 'queued',
  async record(event) {
    // Your server-side integration: any analytics API, data warehouse or webhook.
    await sendToYourDestination(event)
  },
}
```

Supply `analytics` in your plugin options only if external forwarding is desired. GA4, PostHog, Mixpanel, Segment and custom destinations can use this contract; only the Segment helper is bundled. Use `delivery: 'queued'` to keep destination I/O out of visitor requests. Configure the worker and monitor its outcome. An event and its pending delivery share a database row and transaction. The worker leases a bounded batch, retries failed items and recovers expired leases. Destinations should deduplicate using the stable event ID. A worker crash after a successful network call can replay a message.

### Example: Segment → Mixpanel (optional)

To reuse a server-side Segment client, configure the plugin options like this:

```ts
import { segmentAnalytics } from 'payload-block-experiments/analytics'

const analytics = segmentAnalytics({
  track: message => postToExistingSegmentSource(message),
  exposureEvent: 'Experiment Exposed',
})
```

The host-provided function should resolve when the destination acknowledges the message and reject on failure. For the built-in HTTP adapter, set the server-only `SEGMENT_WRITE_KEY` and optionally `SEGMENT_REGION=eu` in the example. Schedule `yarn analytics:flush` at least once a minute and size the batch/frequency for your event volume. The example leases up to 50 records per enabled ledger per invocation. See [the worker](../example/worker.ts) and [the adapter](../packages/payload-block-experiments/src/analytics.ts). Queued events include a timestamp, anonymous identity, stable message ID, experiment, variant, placement, page, goal and permitted scope properties. Use separate source credentials for staging.

For an existing Segment → Mixpanel setup:

1. Map `analyticsIdentity(req)` to the same consented anonymous ID used for ordinary Segment events. The example reads a plain UUID-style `ajs_anonymous_id` cookie. Customize this for your host's persistence format. When identity is unavailable the adapter uses the plugin pseudonym; joining to other funnels then requires an explicit identity mapping.
2. In the Mixpanel destination, preserve that identity, event time and message ID. In Mixpanel's experimentation settings select **Experiment Exposed**, string property **experiment_id** as the experiment name and **variant_id** as the variant. Preserve **page_id** and **placement_id** for breakdowns. Use a project/environment-specific prefix or separate sources when combining multiple installations with overlapping IDs.
3. Keep sending existing business events exactly once in your normal pipeline. The plugin emits a separate **Experiment Conversion Attributed** observation per credited experiment and carries its **source_event_id**. Use the original event for business totals and the attributed event for the plugin's scoped placement metric.
4. Verify one exposure in Segment's source debugger, the same anonymous user and variant in Mixpanel, one source business event and the expected attributed observation. The external product's conversion window, identity merges and denominator must match the question you are asking.

[Segment Track specification](https://www.twilio.com/docs/segment/connections/spec/track) · [Mixpanel experiments](https://docs.mixpanel.com/docs/experiments)

## Move from a source checkout

Install the private tarball first. Replace imports from a copied `plugin/` directory with the [public package entry points](../packages/payload-block-experiments/README.md#public-entry-points). Remove source-relative admin component paths to use the package defaults and regenerate the Payload import map. The standalone package uses the same collection slugs, placement references and experiment IDs as the source version. Packaging alone requires no change to existing experiment data.
