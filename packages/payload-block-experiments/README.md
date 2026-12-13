# Payload Block Experiments — A/B testing plugin for Payload CMS

`payload-block-experiments` is a self-hosted A/B testing plugin for Payload CMS 3 and the Next.js App Router. Editors can split test an existing block, compare variants on desktop and mobile, and roll out a winner across linked pages. Results stay in your PostgreSQL or MongoDB database unless you configure external analytics.

[Website](https://ramsomewhere.github.io/payload-block-experiments-site/) · [Watch the 32-second demo](https://ramsomewhere.github.io/payload-block-experiments-site/demo/) · [Developer tutorial (7:08)](https://ramsomewhere.github.io/payload-block-experiments-site/demo/tutorial/) · [Sample size calculator](https://ramsomewhere.github.io/payload-block-experiments-site/calculator/) · [Test a booking link](https://github.com/ramsomewhere/payload-block-experiments#how-to-ab-test-a-block-in-payload-cms) · [Integration guide](https://github.com/ramsomewhere/payload-block-experiments/blob/main/docs/integration.md)

## Choose your first experiment

- [A/B test one CTA across pages](https://ramsomewhere.github.io/payload-block-experiments-site/guides/block-testing/). Keep the same variant for each visitor and compare clicks by placement.
- [Compare complete landing pages](https://ramsomewhere.github.io/payload-block-experiments-site/guides/page-testing/). Enable page variants and runs to measure the effect of a different layout.
- [Track a confirmed conversion](https://ramsomewhere.github.io/payload-block-experiments-site/guides/conversions/). Record an outcome on the server and optionally [forward events to GA4 or PostHog](https://ramsomewhere.github.io/payload-block-experiments-site/guides/analytics/).

## Install

Use a Node.js release supported by your Payload version (at least 22), React 19 and a TypeScript Payload 3 project with drafts enabled. From the app root, run the following commands with version 0.2.0 or later. For an unreleased build, replace the install command with `npm install ./payload-block-experiments-0.3.1.tgz`.

```sh
npm install payload-block-experiments
npx payload-block-experiments init
npx payload-block-experiments doctor
```

**Official Website template** — `init` shows a file list before writing. It registers the plugin, reuses your blocks, connects the server renderer, adds a **Link clicked** goal to CMS links and generates the admin import map and types with your local Payload CLI. The homepage and slug route become dynamic. Existing proxy or middleware code stays intact and needs manual composition.

**Before measuring** — connect your consent manager to the `ab-consent=yes` cookie and dispatch `window.dispatchEvent(new Event('ab-consent-change'))` on opt-in. Review editor permissions. MongoDB requires a replica set with transactions. For PostgreSQL, generate and review your app's migration before deploying. The installer never runs migrations.

[Next.js App Router example](https://ramsomewhere.github.io/payload-block-experiments-site/guides/nextjs-app-router/) · [Self-hosting with PostgreSQL or MongoDB](https://ramsomewhere.github.io/payload-block-experiments-site/guides/self-hosted/)

**Custom app** — preview changes with `init --dry-run`. Use `init --manual --pages articles --layout content.sections` for your own renderer. The plugin discovers the blocks field inside tabs, groups, rows and collapsibles. The dashboard in Payload Admin lists tests by status, with links to results.

Tested with the official Website template on Payload 3.96.0, Next.js 16.4.6 and MongoDB 8, and with the demo on Payload 3.94.2, Next.js 15.4.11 and PostgreSQL 17.

[Setup, consent and troubleshooting](https://github.com/ramsomewhere/payload-block-experiments/blob/main/docs/integration.md#install-in-an-existing-project)

## What can I test?

- **One block across several pages.** Try different calls to action or headlines. Visitors keep the same variant across placements of the same experiment. Compare conversions by page or placement and release a winner once.
- **Several blocks on one page.** Set a separate goal and traffic split for each test. Use [mutual exclusion groups](https://github.com/ramsomewhere/payload-block-experiments/blob/main/EDITOR-GUIDE.md#target-an-audience) to keep audiences separate.
- **An entire page.** Enable [full-page A/B testing](#optional-native-page-variants-and-runs) to compare landing pages and review click or business conversion rates and lift in Payload Admin.

## Optional controls in 0.3.0

Start with the standard exposure report. Enable each extra feature independently.

- [Schedule traffic](https://github.com/ramsomewhere/payload-block-experiments/blob/main/docs/scheduling.md) with `scheduling: true`. A trusted worker starts, resumes or pauses block and full-page tests. The editor still chooses the winner.
- [Advanced statistics](https://github.com/ramsomewhere/payload-block-experiments/blob/main/docs/advanced-statistics.md) with `advancedStatistics: true` adds a sample-size and duration calculator, sequential intervals, a sample ratio mismatch check, daily charts and device, campaign and language breakdowns. The admin loads the report on demand. The public page never loads a chart library. Enabling the feature records consented first assignments on the server.
- [Server-confirmed page conversions](https://github.com/ramsomewhere/payload-block-experiments/blob/main/docs/page-experiment-runs.md) use `recordPageBusinessGoal` in your success handler. Existing click goals continue to work.
- [GA4 and PostHog](https://github.com/ramsomewhere/payload-block-experiments/blob/main/docs/integration.md#ga4-and-posthog) use a server-side queue. Neither provider is required for local results.

For a first installation, add `--scheduling` or `--advanced-statistics` to `init`. For an existing installation, edit the options directly. Regenerate types and the import map, review database changes and apply your migration before enabling traffic. Page-run users need the new source event ID field even if the two optional modules are off.

## Manual configuration

The host provides its page layout, block registry, authorization rules, consent and visitor identity. The example below assumes those host functions already exist. The [complete example configuration](https://github.com/ramsomewhere/payload-block-experiments/blob/main/example/model.ts) includes implementations for a multi-tenant host.

```ts
import { blockExperiments, type Options } from 'payload-block-experiments'
import { postgresExperimentLock } from 'payload-block-experiments/adapters/postgres'
import { blocks } from './blocks'
import { analyticsConsent, visitorId } from './host'

const options = {
  // For a single-tenant app, omit scopeOf and the plugin hides Tenant in the admin.
  // Single-tenant authorization defaults apply; override them for finer permissions.
  pages: 'pages',
  layout: 'layout',
  blocks,
  goals: [
    { value: 'primary-cta', label: 'Primary CTA clicked', source: 'click' },
    { value: 'signup-completed', label: 'Signup completed', source: 'business' },
  ],
  lock: postgresExperimentLock,
  consent: analyticsConsent,
  visitor: visitorId,
} satisfies Options

// Add to the plugins array in buildConfig(...).
export const experiments = blockExperiments(options)
```

For a single-tenant app, omit `scopeOf`: no Tenant field is added to the experiment form and authorization callbacks are optional. By default, authenticated users can manage experiments (subject to host page access), and anonymous users can read deliverable experiments only. Supply custom callbacks for finer editorial permissions. For a multi-tenant app, return `{ tenant: page.tenant }` from `scopeOf` and supply `manageAccess`, `readAccess`, `canManage`, `canManagePage` and `canPlace`; the optional Tenant field is available, and the default selector shows that tenant's experiments plus explicitly unscoped global experiments. There is no Location concept in the plugin. Supply `selectionFilter` if your host stores tenant scope differently. The plugin registers `RowAction`, `GoalField` and `Panel` by package path. Regenerate Payload's import map and types, create a migration against your schema, review it and apply it before starting the app.

## Conversion goals

Goals are registered once in `options.goals`, not created separately in the admin for every experiment. Editors choose one of the registered goals when they create an experiment. Goal keys are stored as text, so adding or renaming a goal in your application configuration does not require a Postgres enum migration.

- **Click goal**: add `data-ab-goal="primary-cta"` to a link or button. The plugin records a consenting visitor's interaction after an exposure.
- **Business goal**: call `recordBusinessGoal` only from a trusted server-side success path, after the signup, purchase, booking or other business action is confirmed. A click is not proof that the business action completed.

The goal selector labels each option as Click or Server-confirmed and shows its configured description. Call `recordPageBusinessGoal` from `payload-block-experiments/goals` for full-page runs. Supply the same trusted visitor, consent, stable event ID, occurrence time and optional tenant that you use for block goals.

For a single-tenant host, omit `scopeOf`. For a multi-tenant host, use `scopeOf: (page) => ({ tenant: page.tenant })`. The tenant value is optional; the plugin does not require a multi-tenant model.

## Public entry points

| Import from | API | Runs in |
| --- | --- | --- |
| `payload-block-experiments` | `blockExperiments`, `pageExperiments`, `pageExperimentRuns`, `runExperimentSchedules`, `discoverLayout`, `readLayout`, types `BlockExperimentsOptions`, `Options`, `Scope`, `ConversionGoal`, `AnalyticsEvent`, `AnalyticsAdapter` | Payload config |
| `…/adapters/mongodb` | `mongoExperimentLock` | Payload transaction on a replica set |
| `…/next` | `renderPayloadBlocks`, `collectAssignments` | Next.js Server Component |
| `…/adapters/postgres` | `postgresExperimentLock` | Payload transaction |
| `…/middleware` | `withBlockVisitor`, type `BlockVisitorOptions` | Next middleware |
| `…/render` | `renderLayout`, `PageRunObservation`, type `RenderOptions` | React Server Component |
| `…/admin` | `ExperimentsDashboard`, `Panel`, `RowAction`, `PageRunPanel`, bundled CSS | Payload Admin |
| `…/analytics` | `ga4Analytics`, `postHogAnalytics`, `combineAnalytics`, `segmentAnalytics`, `segmentHTTP`, `flushAnalytics` | Server and delivery worker |
| `…/goals` | `recordBusinessGoal`, `recordPageBusinessGoal` | Confirmed server-side business operation |
| `…/core` | Block and page-run types, collection slugs, assignment and eligibility | Server |

Replace `…` with `payload-block-experiments`. For personalized page requests, use `withBlockVisitor` and pass the visitor ID, authenticated preview state, consent preference and page context into the renderer. Use a batched loader for shared experiments. For routes known to render without personal data, skip the helper or pass `withBlockVisitor(request, null, { personalized: false })` to leave the host's caching behavior in place. Keep visitor-specific request APIs in a dynamic render path and honor `private, no-store` for its HTML and RSC responses.

## Analytics

The admin reads the local event ledger. External providers are optional. Leave `options.analytics` unset for fully self-hosted measurement, attribution and reports. To forward accepted events to any destination, implement the exported `AnalyticsAdapter` interface with `record(event): Promise<void>`. GA4, PostHog and Segment adapters run on the server. Set `delivery: 'queued'` and schedule `flushAnalytics` to keep network delivery outside the visitor request. When using Segment, reuse the host's consented anonymous ID through `analyticsIdentity`.

```ts
import { segmentAnalytics } from 'payload-block-experiments/analytics'

const analytics = segmentAnalytics({
  track: (message) => sendToSegment(message), // resolve after acknowledgment
})
```

Assign the adapter to `options.analytics` only when external forwarding is wanted. You can optionally forward Segment events to Mixpanel, or write your own adapter for any provider. Use the configured click-goal key in `data-ab-goal`. For a confirmed business outcome, call `recordBusinessGoal` from the system that confirms it.

[Integration and demo](https://github.com/ramsomewhere/payload-block-experiments/blob/main/docs/integration.md) · [Editor guide](https://github.com/ramsomewhere/payload-block-experiments/blob/main/EDITOR-GUIDE.md) · [Changelog](https://github.com/ramsomewhere/payload-block-experiments/blob/main/packages/payload-block-experiments/CHANGELOG.md)


## Optional native page variants and runs

The host page collection and its blocks field (configured with `pages` and `layout`) are required by `blockExperiments(options)` because the plugin tests blocks inside that collection. Full-page A/B authoring is a separate optional module: register `pageExperiments(options)` before `blockExperiments(options)` only when you want native page variants. It requires a draft-enabled page collection with a `slug` field. Use `selectPageVariant` and `resolveBlockVisitor` from the middleware entry point for delivery. Supply a published routing manifest, canonical-path handling and cache invalidation as in the demo. Page variants use native document fields, with zero-weight drafts and a total published allocation capped at 100%.

For immutable runs, register `pageExperimentRuns(options)` after `pageExperiments(options)` and before `blockExperiments(options)`. It adds private run and observation collections, authorized start/pause/resume/finish endpoints, a Page experiment runs admin panel, HMAC-signed visitor-bound tickets, consent-aware visible-page exposures, click or server-confirmed conversions, attribution windows from 1–90 days and a results endpoint with exploratory visitor-level confidence intervals. The shared analytics worker can forward page-run events to Segment or another adapter. Business goals accept only trusted server events.

```ts
import {
  blockExperiments,
  pageExperiments,
  pageExperimentRuns,
} from 'payload-block-experiments'

plugins: [
  pageExperiments(options),
  pageExperimentRuns(options), // optional: omit if you only need page variants
  blockExperiments(options),
]
```


The feature is opt-in in the demo through `ENABLE_PAGE_EXPERIMENT_RUNS=1`. Review and apply `migrations/20261209_000001_page_experiment_runs.ts`, regenerate Payload types and the import map, and run the migration/browser checks before enabling it in another host. See the [page run guide](https://github.com/ramsomewhere/payload-block-experiments/blob/main/docs/page-experiment-runs.md).

## License

[MIT](https://github.com/ramsomewhere/payload-block-experiments/blob/main/LICENSE)
