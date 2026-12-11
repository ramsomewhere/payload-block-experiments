# Schedule experiment traffic

Enable scheduling when an editor needs to start or pause traffic at a future time. The worker applies the change on its first check after the selected time. A scheduled end **pauses traffic and returns visitors to the control**. It never picks a winner or releases a variant. The experiment remains available for review, resumption or a manual finish.

## Enable the queue

Add `scheduling: true` to `blockExperiments`. For full-page runs, set it on `pageExperimentRuns` too. Keep your existing access callbacks, conversion goals, transaction lock and page router.

```ts
plugins: [
  pageExperiments(options),
  pageExperimentRuns({ ...options, scheduling: true }),
  blockExperiments({ ...options, scheduling: true }),
]
```

For block tests alone, use only the last plugin. Regenerate the Payload import map and types. Apply your database migration for the private `experiment-schedules` collection before serving the updated app. All replicas and the worker must use the same configuration, database and locking strategy. MongoDB requires a transaction-capable replica set.

Run a trusted job every minute. The package does not start timers in the web server and exposes no HTTP endpoint to run the queue.

```ts
import { getPayload } from 'payload'
import { runExperimentSchedules } from 'payload-block-experiments'
import config from './payload.config'

const payload = await getPayload({ config })
try {
  const result = await runExperimentSchedules(payload, { limit: 50 })
  console.log(result)
  if (result.blocked || result.retried || result.callbackErrors) process.exitCode = 1
} finally {
  await payload.destroy()
}
```

This example owns the Payload instance. Keep a shared application instance open when running inside a long-lived process. The default batch size is 50 and the maximum is 500. Increase the frequency or batch size if the queue grows. The server-only `only` option can limit a run to one target, for example `{ only: { kind: 'block', target: 42 } }`.

In this repo, enable `ENABLE_EXPERIMENT_SCHEDULING=1` for both the app and worker, and `ENABLE_PAGE_EXPERIMENT_RUNS=1` for page tests. Run `yarn schedules:run` once to check the queue, then schedule the same command with your process manager or cron. The demo's standalone worker relies on the site's 60-second cache refresh. Production sites with longer caches should connect `invalidate` and `onRunChange` to a cache invalidator that works outside HTTP requests.

## Editor workflow

1. Save the block experiment and review its placements. For a page run, publish the original and variants, check their traffic allocation and select the goal and attribution window.
2. Open **Schedule traffic** on the experiment or the original page. Enter a start time and optionally an end time. A paused test offers **Resume at**. An active test accepts only an end time.
3. Choose **Save schedule**. Dates use the browser's displayed time zone and are stored as UTC instants. The scheduler rejects nonexistent local times during a daylight saving change. For an ambiguous repeated hour, the browser selects the earlier occurrence.
4. Refresh the document after the worker runs to see the new state. **Update schedule** replaces outstanding dates. **Cancel schedule** cancels only future actions. It leaves current traffic unchanged.

A scheduled start does not publish drafts. The worker checks the saved block version and affected page IDs, or the published page versions and allocation, plus the goal source. Click and server-confirmed business goals are both supported. A changed definition, changed run revision, deleted editor or lost permission can block a pending action. When **Review required** appears, inspect current traffic and permissions before scheduling again. If an automatic pause is blocked, **the experiment can still be active**. Pause it manually from an authorized account.

## Operations

Each target has a single private queue row. A revision prevents a stale browser or a competing worker from overwriting a newer decision. The queue stores the scheduling editor's ID and auth collection. Each attempt reloads the user and invokes the normal start or transition handler with user access checks inside the same database transaction as the queue update. Custom access callbacks must be able to authorize a local Payload request without browser cookies.

If the worker misses the entire scheduled window, the action expires without starting traffic. A start with no end runs at the next check, even if the worker was offline. Temporary failures retry after one minute. A rejected or stale action is blocked until an editor reviews it. Inspect the worker's `blocked`, `retried` and `callbackErrors` counters in your job monitor. Cache callbacks run after commit. On a callback failure, invalidate the affected cache manually. Repeating the worker will not replay the committed transition.
