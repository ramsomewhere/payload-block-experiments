# Native page experiment runs

A page run compares the original page with its published variants. At launch,
Payload saves the page IDs, paths, weights, control, tenant, conversion goal,
goal source and attribution window. Each run gets a fresh assignment key.
Pausing serves the control. Resuming restores the original assignment.
Finishing releases the selected winner.

## Configure a run

Register `pageExperiments(options)` followed by `pageExperimentRuns(options)`.
The example enables the latter with `ENABLE_PAGE_EXPERIMENT_RUNS=1`. Install
the same database lock, consent check and visitor resolver on both the
measurement endpoint and the trusted success callback. Use PostgreSQL or a
MongoDB replica set with Payload transactions enabled. Both store the run and
its observations in private, default-deny collections.

For PostgreSQL, review and apply the host's generated migrations before
deploying the new version. Upgrading an existing page-run installation to
v0.3 adds a nullable `sourceEventID` field to `page-run-observations`.
MongoDB does not require a SQL migration. Regenerate Payload types and the
admin import map after changing the plugin configuration. Runs created before
v0.3 retain their click behavior. Start a new run to change the goal source.

From the original page in Payload Admin, publish the variants, set their
traffic split and select a conversion goal. Choose an attribution window
between 1 and 90 days. The default is 7 days. A run locks enrolled pages,
including their drafts, against edits, deletion and enrollment in another
live run until it finishes.

## Count a confirmed business outcome

Use a business goal for a saved form, completed booking or captured payment.
Register the goal with the same key in the run configuration and the server
integration.

```ts
import type { ConversionGoal } from 'payload-block-experiments'

const goals: ConversionGoal[] = [
  { value: 'booking-click', label: 'Booking link click', source: 'click' },
  { value: 'payment-captured', label: 'Payment received', source: 'business' },
]
```

Call `recordPageBusinessGoal` from trusted server code once the action succeeds.
This example uses the payment record returned by the server. Pass the same
Payload request so the helper can use the request identity, consent decision
and any open transaction.

```ts
import { recordPageBusinessGoal } from 'payload-block-experiments/goals'

const credits = await recordPageBusinessGoal(req, options, {
  goal: 'payment-captured',
  eventID: 'payment-' + payment.id,
  occurredAt: payment.capturedAt.toISOString(),
  tenant: payment.tenantID,
})
```

Use an opaque event ID of at most 128 characters and the actual confirmation
time. Reuse both values on retries. Omit `tenant` for unscoped runs. Resolve
the tenant and visitor from trusted application state. For a payment webhook,
verify the provider signature and recover the original shopper's identity
and consent from server-side records before invoking the helper. Never copy
these values from an unverified form submission or expose the helper as a
public conversion endpoint.

The return value is the number of newly credited runs. Each qualifying run
credits the page and variant from its recorded exposure. Credit requires an
active run, the same tenant, visitor and business goal, and an exposure no
later than the event and within the run's attribution window. A visitor can
convert only once per run. Retries, missing consent or identity, and
ineligible exposures earn zero credits. Paused and finished runs do not
receive late conversions. Invalid event identities, times and unregistered
business goals raise an error.

The example in [demo-requests.ts](../example/demo-requests.ts) uses Payload's
`afterChange` hook to count a newly saved request. It calls
`recordBusinessGoal` for block experiments and `recordPageBusinessGoal` for
page runs sequentially. Each evaluates its own exposures. A qualifying
purchase can count in both reports.

## Observe visits and clicks

The server issues a signed ticket bound to the run, page, variant, tenant,
goal, visitor pseudonym and expiry. The example's `PageRunObservation` sends
an exposure when the page is visible and consent is present. For click goals,
a matching `data-ab-goal` triggers a conversion after a recorded exposure.
The observation endpoint rejects browser conversions for server-confirmed
goals, including requests with a valid ticket. Changing the configured source
cannot turn an active business run into a click run.

A transaction lock and a unique event key deduplicate observations across
replicas. The built-in report counts exposures, visitors, conversions and
converted visitors without an external analytics account. With an analytics
adapter enabled, the event key is the destination idempotency key. Business
conversions also carry the server's `sourceEventID`. An inline adapter runs
after the plugin's transaction commits. A caller-owned transaction leaves
delivery to the outbox worker so rolled-back events never reach a destination.
Run `flushAnalytics` regularly for queued delivery and failed inline attempts.

## Lifecycle and reporting API

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/api/page-runs/start` | Start with `{ root, goal, windowDays?, variants: [{ pageID, weight }] }` |
| GET | `/api/page-runs/:id` | Read the immutable snapshot and current revision |
| GET | `/api/page-runs/by-page/:id` | Look up the latest run for an original or variant |
| POST | `/api/page-runs/:id/transition` | Submit `{ revision, type, winner? }` to pause, resume or finish |
| POST | `/api/page-runs/observe` | Submit a signed exposure or click with `{ ticket, kind }` |
| GET | `/api/page-runs/:id/results` | Read authorized per-variant counts and statistics |

Supply the original page and at least one alternate, with non-negative
weights adding up to 100%. The server resolves paths and the goal source from
published documents and host configuration. Finishing requires an enrolled
winner. A stale revision returns HTTP 409. Historical access requires
permission to manage the published original. The default pointwise confidence
intervals are exploratory and do not adjust for repeated looks or multiple
comparisons.

## Route and verify the example

The example resolves the latest run against currently published page IDs,
tenant scopes and original-page relationships. A missing member of an active
run or an unavailable winner falls back to the control. Without a published
control there is no run route. Invalidate the original route after each
lifecycle commit and purge stale CDN entries across replicas. Routes with
runs use private, no-store responses. Ordinary pages retain their existing
ISR behavior.

Use a disposable integration database. Set the example's environment variables
and keep the page-run flag consistent across generation, migration, seeding,
build, server and browser tests.

```sh
export ENABLE_PAGE_EXPERIMENT_RUNS=1
yarn install --frozen-lockfile
yarn generate:types
yarn generate:importmap
yarn migrate
yarn seed
yarn build
yarn start -p 3100
```

In another terminal with the same environment, run the lifecycle test and the
goal tests.

```sh
yarn test:e2e --grep 'persisted page run measures consented exposures and clicks'
node --import tsx --test tests/page-goals.test.ts
```

For a MongoDB integration check, set `AB_MONGO_TEST_URI` to a disposable replica
set URI with the `replicaSet` option. Set `AB_MONGO_TEST_ROOT` to the application
directory containing Payload and its MongoDB adapter if they are installed
separately. Run `node --import tsx --test tests/mongo.test.ts`. The test uses a
randomly named database and drops it on completion.
