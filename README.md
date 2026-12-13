# Payload Block Experiments — A/B testing plugin for Payload CMS

[Website](https://ramsomewhere.github.io/payload-block-experiments-site/) · [Installation](https://ramsomewhere.github.io/payload-block-experiments-site/install/) · [Developer guides](https://ramsomewhere.github.io/payload-block-experiments-site/guides/) · [Sample size calculator](https://ramsomewhere.github.io/payload-block-experiments-site/calculator/)

[![npm version](https://img.shields.io/npm/v/payload-block-experiments)](https://www.npmjs.com/package/payload-block-experiments)

Payload Block Experiments is an open-source **A/B testing plugin for Payload CMS 3 and Next.js**. Turn an existing block into a split test, edit both variants in Payload Admin and track conversions in PostgreSQL or MongoDB. You can also test entire pages.

Use one experiment for a booking button across several pages. Each visitor sees the same variant wherever that experiment appears. When you choose a winner, every linked page picks it up on the next request.

<a id="demo"></a>

**[Watch the 32-second demo](https://ramsomewhere.github.io/payload-block-experiments-site/demo/)** · [Editor walkthrough (1:28)](https://ramsomewhere.github.io/payload-block-experiments-site/demo/walkthrough/) · [Developer tutorial (7:08)](https://ramsomewhere.github.io/payload-block-experiments-site/demo/tutorial/)

Test “Learn more” against “See tour dates” on two pages. Follow the same visitor across both pages, check the click count and publish one label. All sessions are synthetic. Only the tutorial has sound.

[![Compare two booking links in a Payload CMS A/B test](https://ramsomewhere.github.io/payload-block-experiments-site/assets/short-poster.webp)](https://ramsomewhere.github.io/payload-block-experiments-site/demo/)

[Installation](#installation) · [Integration guide](docs/integration.md) · [Editor guide](EDITOR-GUIDE.md) · [Package API](packages/payload-block-experiments/README.md) · [Changelog](packages/payload-block-experiments/CHANGELOG.md)

## How to A/B test a block in Payload CMS

Run the [PostgreSQL and Docker Compose example](example/README.md) with the published npm package, or try the [workspace demo](docs/integration.md#run-the-demo). The question is whether changing the booking link from “Open bookings” to “Check availability” gets more visitors to click.

1. In Payload Admin, open **Main page** and select **Create experiment from this block** on the booking block. Open the experiment.
2. Keep the original label in A and enter “Check availability” in B. Set each variant to 50% and select **Booking link click** as the goal.
3. Save, compare the desktop and mobile previews, activate the experiment and publish the page draft.
4. Open `/demo` in a private window, allow analytics and click the booking link. In **Experiment results**, refresh the report to see the exposure and conversion for the assigned variant.

This goal counts clicks. To measure completed bookings, [record a business goal](docs/integration.md#conversion-goals) after your server confirms the booking. The [editor guide](EDITOR-GUIDE.md#reuse-the-test-and-see-it-as-a-visitor) shows how to reuse the test on another page.

## What editors can do

- Start a test from an existing block in a page draft. Edit the variants with the host's native block fields.
- Reuse the same experiment on other pages. Review affected pages before applying a shared change.
- Compare variants side by side at mobile and desktop widths. Authenticated previews are excluded from the results.
- Read exposure and conversion counts per variant, page and placement. The report shows both conversion denominators.
- Choose a winner, review the release history, or convert a single placement into a regular block.
- Optionally run full-page experiments with native page variants, consent-aware visitor measurement, conversion reporting, pause/resume and winner release.

![Payload Admin comparing two variants of a booking block side by side](docs/assets/compare-variants.png)

## Block or full-page A/B testing?

| What you want to test | What to enable | What you can measure |
| --- | --- | --- |
| A headline, call to action or other block across one or more pages | [Block experiments](docs/integration.md#integrate-the-plugin) | Clicks and server-confirmed outcomes, including conversions on a later page |
| A different layout or a complete landing page | [Page variants and experiment runs](docs/page-experiment-runs.md) | Clicks or confirmed outcomes, visitor conversion rates and lift for each page variant |

Both modes use your own database. You can run multiple block tests on one page and [keep their audiences separate](EDITOR-GUIDE.md#target-an-audience). External analytics services and multi-tenancy are optional.

## How to implement A/B testing in Payload CMS

Start with the [installation guide](https://ramsomewhere.github.io/payload-block-experiments-site/install/). The MIT-licensed plugin runs in your application. You can measure conversions without a third-party service.

| If you need to… | Follow this example |
| --- | --- |
| Serve a variant from a React Server Component | [Next.js App Router and cache behavior](https://ramsomewhere.github.io/payload-block-experiments-site/guides/nextjs-app-router/) |
| Use your existing database | [PostgreSQL migrations and MongoDB replica sets](https://ramsomewhere.github.io/payload-block-experiments-site/guides/self-hosted/) |
| Test a new landing page under the original URL | [Full-page split testing](https://ramsomewhere.github.io/payload-block-experiments-site/guides/page-testing/) |
| Track a CTA click or a completed booking | [Conversion goals and attribution](https://ramsomewhere.github.io/payload-block-experiments-site/guides/conversions/) |
| Forward events to your analytics stack | [GA4 and PostHog worker setup](https://ramsomewhere.github.io/payload-block-experiments-site/guides/analytics/) |

## Optional controls in 0.3.0

Start with the standard exposure report. Enable each extra feature independently.

- [Schedule traffic](docs/scheduling.md) with `scheduling: true`. A trusted worker starts, resumes or pauses block and full-page tests. The editor still chooses the winner.
- [Advanced statistics](docs/advanced-statistics.md) with `advancedStatistics: true` adds a sample-size and duration calculator, sequential intervals, a sample ratio mismatch check, daily charts and device, campaign and language breakdowns. The admin loads the report on demand. The public page never loads a chart library. Enabling the feature records consented first assignments on the server.
- [Server-confirmed page conversions](docs/page-experiment-runs.md) use `recordPageBusinessGoal` in your success handler. Existing click goals continue to work.
- [GA4 and PostHog](docs/integration.md#ga4-and-posthog) use a server-side queue. Neither provider is required for local results.

For a first installation, add `--scheduling` or `--advanced-statistics` to `init`. For an existing installation, edit the options directly. Regenerate types and the import map, review database changes and apply your migration before enabling traffic. Page-run users need the new source event ID field even if the two optional modules are off.

## Generic configuration

The plugin is not tied to a particular business model. Conversion goals are registered in your application through `options.goals`; editors choose from that list when creating an experiment. Click goals use `data-ab-goal`, while business goals are recorded only from trusted server-side success handlers. Goal keys are text-backed, so adding a new goal does not require a database enum migration.

Tenant scoping is optional. Omit `scopeOf` for a single-tenant application and the Tenant field is hidden. For multi-tenant applications, return `{ tenant: page.tenant }` from `scopeOf`. There is no Location field or location-specific scope.

Block experiments require a host page collection and its blocks layout. Full-page variants are a separate optional module: add `pageExperiments(options)` only if you want page-level A/B tests, and add `pageExperimentRuns(options)` only if you also need immutable runs and page-level reporting.

## Payload Admin UI

The editor experience is designed around the work editors actually do: create variants, understand how traffic is split, monitor outcomes and release a winner without leaving Payload.

### Page variants

The redesigned **Page variants** panel puts the original page and its control allocation first, followed by at-a-glance variant counts, a live traffic distribution bar and linked variant cards. Each card shows its publication state, saved traffic weight and live allocation. Draft variants remain clearly distinct from variants receiving traffic.

![Redesigned Page variants dashboard in Payload Admin, showing the original page, traffic allocation and variant cards](docs/assets/page-variants-panel.png)

### Experiment runs

The **Experiment runs** dashboard makes an active test easier to monitor. It summarizes unique visitors, visible exposures, converted visitors and visitor conversion rate, then breaks performance down by variant with conversion rate, absolute lift, relative lift and confidence intervals. Pause/resume and winner release actions are grouped in a dedicated traffic-controls area.

![Redesigned Page experiment runs dashboard in Payload Admin, showing run status, KPI cards, traffic allocation and per-variant performance](docs/assets/page-run-panel.png)

The standard report shows exploratory visitor-level estimates with pointwise 95% intervals. Repeated looks and multiple comparisons require the optional sequential report. They must not be used as an automatic winner rule. Measurement requires analytics consent and a visible page. Click conversions are deduplicated and attributed only after an exposure. Confirmed business conversions require a trusted server-side integration.

### Block experiment results

The block experiment panel also includes an at-a-glance summary for unique visitors, exposures, conversions and visitor conversion rate, above the detailed per-variant report. The existing side-by-side preview, linked-page breakdown, statistical analysis, release history and lifecycle controls remain available.

![Payload Admin showing traffic allocation, variant results and linked pages](docs/assets/experiment-results.png)

### Full-page experiment setup

`pageExperiments(options)` adds native page variants to the existing Pages collection. Editors can duplicate an original page, edit each variant with regular Payload fields, and publish it with a traffic percentage. The original receives the remaining traffic.

The optional `pageExperimentRuns(options)` plugin snapshots the published allocation into an immutable run. Editors can choose a conversion goal and attribution window, then start, pause, resume or finish the run and release a winner. Page-run persistence is opt-in in the demo with `ENABLE_PAGE_EXPERIMENT_RUNS=1`. Generate and review migrations for your host schema and regenerate Payload types and the import map before enabling it in another host. See the [page-run guide](docs/page-experiment-runs.md).

## Installation

Install [payload-block-experiments from npm](https://www.npmjs.com/package/payload-block-experiments) in your Payload app.

Use Node.js 22+, React 19 and a TypeScript Payload 3 project with drafts enabled. From the app root, run the following commands with version 0.2.0 or later. For an unreleased build, replace the install command with `npm install ./payload-block-experiments-0.3.1.tgz`.

```sh
npm install payload-block-experiments
npx payload-block-experiments init
npx payload-block-experiments doctor
```

**Official Website template** — `init` shows a file list before writing. It registers the plugin, reuses your blocks, connects the server renderer, adds a **Link clicked** goal to CMS links and generates the admin import map and types with your local Payload CLI. The homepage and slug route become dynamic. Existing proxy or middleware code stays intact and needs manual composition.

**Before measuring** — connect your consent manager to the `ab-consent=yes` cookie and dispatch `window.dispatchEvent(new Event('ab-consent-change'))` on opt-in. Review editor permissions. MongoDB requires a replica set with transactions. For PostgreSQL, generate and review your app's migration before deploying. The installer never runs migrations.

**Custom app** — preview changes with `init --dry-run`. Use `init --manual --pages articles --layout content.sections` for your own renderer. The plugin discovers the blocks field inside tabs, groups, rows and collapsibles. The dashboard in Payload Admin lists tests by status, with links to results.

Tested with the official Website template on Payload 3.96.0, Next.js 16.4.6 and MongoDB 8, and with the demo on Payload 3.94.2, Next.js 15.4.11 and PostgreSQL 17.

[Setup, consent and troubleshooting](docs/integration.md#install-in-an-existing-project)

Full-page run persistence is opt-in through `pageExperimentRuns(options)` and `ENABLE_PAGE_EXPERIMENT_RUNS=1`. Review the migration and [page-run guide](docs/page-experiment-runs.md) before enabling it.

<details>
<summary>Build and install a local tarball from this repository</summary>

Run these commands from the repository root.

```sh
nvm use
corepack enable
yarn install --frozen-lockfile
yarn pack:plugin
```

Copy the resulting tarball into your app’s `vendor/` directory and install it from the app root.

```sh
yarn add file:./vendor/payload-block-experiments-0.3.1.tgz
```

</details>

### Manual integration for custom apps

1. Register `blockExperiments(options)` with the same blocks as your draft-enabled page layout. Supply the host's permission rules, consent lookup, visitor lookup and conversion goals. [Working options](example/model.ts) · [Payload config](payload.config.ts)
2. Run `yarn payload generate:types`, `yarn payload generate:importmap` and, for PostgreSQL, `yarn payload migrate:create add_block_experiments`. Review and apply your host migration with `yarn payload migrate`.
3. Apply `withBlockVisitor` on public content routes. Pass the visitor ID and page context into `renderLayout` in the Server Component. Provide the existing block renderer and a batched loader that honors public or authenticated preview access. [Middleware](middleware.ts) · [Server-rendered page](app/%28site%29/%5B%5B...slug%5D%5D/page.tsx)
4. Connect a goal to an actual interaction. Use `data-ab-goal` for a click or `recordBusinessGoal` for a confirmed server event. The admin reads the local results. Use a bundled adapter for GA4, PostHog or Segment, or supply a custom destination. [Analytics integration](docs/integration.md#optional-external-analytics-adapters)

The demo uses the native `pageExperiments(options)` plugin for full-page variant authoring and `pageExperimentRuns(options)` for immutable runs, page-level exposure/conversion measurement, results and lifecycle controls. See the [legacy page schema and cutover notes](docs/integration.md#native-page-level-ab-authoring) for existing installations. Page runs support clicks and confirmed conversions through a trusted server callback. Block assignments are resolved by the layout renderer, so the number of page documents stays the same as you add block experiments.

## Try the demo

Follow the [database and demo setup](docs/integration.md#run-the-demo), sign in to `/admin`, then open `/demo` and `/demo/sub` as a visitor. The [editor guide](EDITOR-GUIDE.md) walks through creation, preview, measurement, choosing a winner and detaching a placement.

## Develop and verify

| Command | Purpose |
| --- | --- |
| `yarn build:plugin` | Compile the plugin, declarations and admin CSS. Run after editing package source. |
| `yarn test:package` | Pack and install the archive in a fresh consumer, then verify runtime exports and TypeScript resolution. |
| `yarn typecheck && yarn test && yarn build` | Check the host, run unit tests and build the production app. |
| `yarn test:e2e` | Exercise the editor and visitor flows against a seeded, running demo. |

The reusable code lives in [packages/payload-block-experiments](packages/payload-block-experiments). The app, example blocks and database migrations at the repository root form the integration fixture. See [verification](VERIFICATION.md) for coverage and [maintainer instructions](docs/releasing.md) for building and verifying a release.

## License

[MIT](LICENSE)
