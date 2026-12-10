# Independent experimentation roadmap

## First increment: statistical reports and factorial planning

The package has no third-party statistical engine. The authenticated manager report
now includes visitor-level conversion rates, 95% Wilson score intervals, Newcombe
hybrid-score intervals for the absolute difference against the first variant, and
relative lift (undefined when the control rate is zero). The UI marks them as
exploratory. These are pointwise intervals, not sequentially valid or adjusted
for multiple comparisons. Visibility, consent and conversion delay can bias
observed rates; a user exposed to several placements is counted only once per
experiment. An exposure-allocation warning uses a conservative Hoeffding union
bound under equal observation probability and independent assignment. It is not
a formal assignment-level sample-ratio mismatch test.

`planFactorial` (from `payload-block-experiments/core`) generates combinations
of factor-level IDs, with the first combination as control and integer traffic
weights summing to 100. By default it permits up to 16 combinations; it does not
create documents, patch nested blocks, estimate main effects or activate tests.
The current editor still supports manually authored A/B/n variants.

```ts
import { planFactorial } from 'payload-block-experiments/core'

const combinations = planFactorial([
  { key: 'headline', levels: ['original', 'short'] },
  { key: 'cta', levels: ['learn', 'start'] },
])
// Four combinations, each with 25% allocation.
```

## Release gates identified in the first increment

1. **Native page experiments**: own page-variant collection or page reference schema,
   scoped draft/preview/activation/rollback API, and weighted deterministic assignment.
   Use the same first-party visitor identity and observation/goal ledger as block
   experiments. Preserve canonical URLs and reject direct variant paths. Audit
   relation, version and tenant validation. Rehearse upgrades from the
   legacy schema to preserve content, IDs and historic observations. The
   current native authoring and run modules are described in the
   [integration guide](integration.md#native-page-level-ab-authoring).
2. **Statistics**: define a fixed-horizon sample-size plan and maturation window,
   control false positives across comparisons, add assignment-level SRM (separate
   from exposure mismatch), and evaluate sequential inference before any automated
   recommendation. Validate the methods against reference fixtures and simulations.
3. **Active-route caching**: do not publicly cache visitor-bound signed tickets,
   cookies, consent state or preview HTML/RSC. Start with cached published
   content snapshots by tenant/locale/revision and retain private responses.
   Consider cacheable variant shells only after separating observations and
   request identity. Bound combination cardinality and support multi-instance
   invalidation; benchmark cold/warm HTML and RSC, p95 and SQL calls with a CDN.
4. **Factorial authoring**: persist factor IDs and levels with immutable assignments,
   validate field patches against registered block schemas, generate native variant
   rows with distinct IDs via existing copy logic, and add an editor with previews,
   combination limits and sample-size estimates. Analyze main effects and interactions
   with an explicit model that handles unequal cell sizes and multiple testing.
5. **Distribution and onboarding**: support single-tenant hosts by omitting `scopeOf`, alongside
   optional tenant-scoped adapters, test a fresh consumer against Next 15 and 16 and supported
   Payload versions, run the end-to-end suite against PostgreSQL, publish docs and
   deploy a resettable demo with synthetic data. Decide license, package visibility,
   npm name and deployment credentials before publication.

## Second increment: native page delivery

The demo middleware now uses the package's Edge-compatible `selectPageVariant`
and `resolveBlockVisitor` APIs. The routing manifest is derived from published
PostgreSQL page records, not the FocusReactive global manifest. Published
variants must have a published root original in the same tenant.
Unused allocation serves the control, and invalid or overallocated manifests
serve the control rather than silently normalizing weights. Variant order is
stable by ID. Page and block assignments share the same visitor cookie, with
separate hash namespaces. Preview requests bypass native random assignment.

**Migration caveat:** returning visitors can change page buckets at cutover
because the native router uses its own assignment. Changing weights or page
keys also changes assignment. Plan a deliberate restart or an assignment
migration for active experiments. The routing manifest cache retains the
existing invalidation and TTL constraints, including external CDN purges.

The new standalone page-routing module passed strict TypeScript compilation
and isolated Node 22 assertions against an exact Git blob copy: 2,000 visitor
IDs gave 627 B, 397 C and 976 control assignments for a 30/20/50 split; repeated
and reordered inputs were stable. Invalid paths and allocations were rejected.
See the [verification guide](../VERIFICATION.md) for integration coverage.


## Third increment: native page authoring

The demo now registers `pageExperiments(options)` and uses its native admin panel, draft duplication, allocation report and scoped validation hooks. The external package and its direct lock entry are removed. The existing page relationship/percentage columns and old manifest storage are retained; no destructive migration was added. Review the generated schema before deploying. Publishing variants with a combined weight above 100%, changing the original relation, nested variants and deleting a parent with variants are rejected. The demo invalidates original and variant paths on REST writes. The optional [page experiment runs module](page-experiment-runs.md) adds immutable runs, metrics and winner release to native page authoring.
