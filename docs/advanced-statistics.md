# Advanced experiment statistics

Enable this optional report before launching a new experiment. It answers a
different question from the exposure report. **What fraction of all consented,
assigned visitors converted within the follow-up window?** A visitor who never
scrolls to the block stays in the denominator. This matters if a variant changes
the chance that a visitor sees the block.

## Enable measurement

Set `advancedStatistics: true` on the options passed to `blockExperiments`.
For native page runs, also pass the flag to `pageExperimentRuns`. Use consistent
visitor, consent and tenant resolution in the renderer and the observation
endpoints. The example uses `ENABLE_ADVANCED_STATS=1`.

```ts
const options = {
  ...existingOptions,
  advancedStatistics: true,
  statisticsCampaigns: ['newsletter', 'summer-sale'],
}
```

Apply the host's database changes for the private `experiment-assignments`
collection, including its unique key. Regenerate the Payload types and admin
import map. The feature is off by default. When enabled, it adds storage and
server work on eligible requests. It does not require an external analytics
service.

The Next.js `renderPayloadBlocks` helper supplies the block assignment callback.
For a custom `renderLayout` integration, pass the following option from your
per-request server renderer. Use the request headers that contain the same
trusted visitor identity used for assignment.

```ts
import { collectAssignments } from 'payload-block-experiments/next'

const assignmentOptions = {
  assignments: (rows, audience) => collectAssignments(payload, requestHeaders, rows, audience),
} satisfies Pick<import('payload-block-experiments/render').RenderOptions<unknown>, 'assignments'>
```

For a page run, call the same helper after resolving the active allocation and
before rendering the selected page. Pass the actual run ID and variant ID.
Skip previews, inactive runs, visitors outside the allocation and cached
responses shared across visitors. See the [example renderer](../example/site-page.tsx).

```ts
await collectAssignments(payload, requestHeaders, [
  { kind: 'page', id: runID, variant: variantID, tenant: page.tenant },
], audience)
```

The collector stores one pseudonymous assignment per visitor and experiment
or page run. It records the first device, locale and campaign. Only campaign
values in `statisticsCampaigns` retain their names. Other campaign values are
grouped as `other` and visits without a campaign as `direct`. Avoid personal
identifiers in the allowlist. Include these records in the host's retention
and deletion policies. Deleting or rewriting a live cohort can invalidate the
statistical guarantees.

## Read a report

Open **Advanced statistics** on the experiment or original page in Payload
Admin. The report loads on expansion and uses the signed-in user's access.
**Refresh analysis** fetches a new snapshot. A saved draft with no assignments
opens the planning calculator.

| Evidence | How to interpret it |
| --- | --- |
| No assignments yet | Plan the test. If traffic has started, check consent, visitor identity and server-side assignment recording. |
| Waiting for more data | Wait for enough expected assignments and for every allocated variant to have completed follow-up. |
| Review data quality | Comparisons are withheld. Resolve the listed collection or allocation issue before interpreting the results. |
| No clear difference yet | The intervals span zero. This does not prove equivalence. |
| Evidence of a difference | At least one comparison excludes zero. Review the direction, plausible magnitude, costs and other outcomes before deciding what to release. |

The first variant is the control. For each visitor the follow-up period starts
at first assignment and lasts the configured number of 24-hour days. A success
requires a matching conversion recorded in the event ledger during that
period. Multiple recorded conversions count once. The sequential comparison
includes **only complete windows**, even when a visitor converts immediately.
A seven-day window therefore introduces at least seven days of lag.

The ordinary exposure report may differ because it uses exposed visitors and
its own event attribution rules. An event delivered after the assignment
window closes can miss the advanced outcome even when its business timestamp
falls inside the window. Pausing or finishing can stop event collection.
Elapsed time alone cannot repair truncated follow-up. Investigate interruptions,
lost events and changes in consent before trusting a result. Start a fresh
experiment after a material tracking change. Historical exposures cannot
reconstruct visitors who were assigned but never exposed.

The daily charts show up to 28 recorded UTC assignment dates. A date without
recorded assignments is omitted. Each plot scales to its own peak. Expand
**Daily values** for exact counts and rates. Filter by variant and inspect
device, campaign or locale in **Segments**. These exploratory views include
incomplete windows, so recent rates can rise. The confidence guarantee below
does not extend to these subgroups, date filters or other experiments.

## Plan sample size and duration

The calculator estimates a **fixed-horizon, two-arm** design. Enter the baseline
rate and a minimum detectable increase in percentage points (pp). For example,
10% plus 2 pp means 12%. Set the two-sided false positive rate (alpha), power,
variant traffic share and expected new consented assignments per day. Use the
combined traffic for the two arms. Inputs are local planning assumptions and
do not edit allocation, alter the analysis or trigger a release.

For a 10% baseline, 2 pp increase, 5% alpha, 80% power and a 50/50 split, the
estimate is 3,841 visitors per arm. At 1,000 new assignments per day, allow
about eight days to enroll and seven more for a seven-day conversion window.
A variant share of 25% changes the targets to 7,556 control and 2,519 variant.

The [Fleiss normal approximation](https://journal.r-project.org/articles/RJ-2021-094/)
uses baseline `p0`, target `p1`, variant share `w`, pooled probability
`p = (1 − w)p0 + w p1` and standard normal quantile `z`.

```text
V0 = p(1 − p) / [w(1 − w)]
V1 = p0(1 − p0)/(1 − w) + p1(1 − p1)/w
N  = [(z(1 − alpha/2) sqrt(V0) + z(power) sqrt(V1)) / (p1 − p0)]²
```

Round each arm up separately, then round enrollment days up and add the
follow-up window. This approximation assumes steady traffic and independent
binary outcomes. Sparse expected successes or failures make it unreliable.
It has no continuity correction. Sequential monitoring and additional variants
can require considerably more data. Reaching the estimate is never a stopping
rule for the sequential report.

## How repeated looks and multiple comparisons work

For each of the `K` positive-weight arms, the analysis inverts a Bernoulli
likelihood-ratio mixture with a Beta(½, ½) mixing distribution. At a candidate
conversion probability `p`, with `s` successes in `n` complete assignments,
the evidence ratio is

```text
E(p) = B(s + ½, n − s + ½) / [B(½, ½) p^s (1 − p)^(n − s)]
```

The confidence sequence retains probabilities with `E(p) < K / 0.05`,
using the closure for reported bounds. Under the candidate probability this
ratio is a nonnegative test supermartingale starting at one. Ville's inequality
bounds the probability of ever excluding the true probability by `0.05 / K`.
A union bound covers all arms at all looks with at least 95% probability.
Subtracting the control's upper bound from each variant's lower bound, and
vice versa, gives simultaneous, conservative intervals for absolute changes.
See [Howard et al. on time-uniform confidence sequences](https://arxiv.org/abs/1810.08240).

This argument assumes a fixed family of variants and a stable conditional
conversion probability within each arm. Visitors must be independent units
with stable identities, eligibility and randomized assignment. Outcomes must
enter in assignment order after complete follow-up, without outcome-dependent
missingness or retrospective changes. Repeated peeking is covered under these
assumptions. Changing the goal, redefining eligibility, or selecting a promising
subgroup after looking invalidates that interpretation.

## Check sample ratio mismatch

The separate SRM diagnostic tests **all first assignments** against the fixed
traffic split. It compares the multinomial likelihood under that split with a
Dirichlet mixture having concentration ½ in every allocated cell. For counts
`nᵢ`, planned probabilities `wᵢ` and multivariate beta function `B`, it computes

```text
E = B(n + ½) / [B(½) product(wᵢ ^ nᵢ)]
p = min(1, 1 / E)
```

This [multinomial sequential test](https://arxiv.org/abs/2011.03567) flags
`p ≤ 0.01` and remains valid under continuous monitoring if each assignment
follows the planned conditional probabilities. The displayed p-value uses the
current counts and can rise again. Investigate any earlier alert even if it
clears. A passing check cannot establish that tracking is complete.

The report waits for at least five expected assignments in each allocated arm
before displaying the test. This is an editorial precaution. Zero-weight arms
are excluded unless they receive traffic, which immediately triggers a mismatch.
The comparison is withheld for an unallocated control, fewer than two allocated
arms, missing exposures in an arm with completed follow-up, an SRM alert or
a server-reported quality warning. Check assignment persistence, routing,
consent timing, rendering and event delivery before drawing conclusions.
