import assert from 'node:assert/strict'
import test from 'node:test'
import {
  choose,
  containsPlacement,
  pseudonym,
  sign,
  validateExperiment,
  verify,
  type Experiment,
} from 'payload-block-experiments/core'
import { copyRow } from '../packages/payload-block-experiments/src/copy'
const schemas: any[] = [
  {
    slug: 'a',
    fields: [
      { type: 'array', name: 'items', fields: [] },
      { type: 'relationship', name: 'article', relationTo: 'articles' },
      { type: 'json', name: 'opaque' },
    ],
  },
]
const draft: Experiment = {
  id: 1,
  name: 'demo',
  state: 'draft',
  goal: 'click',
  tenant: 't',
  updatedAt: 'x',
  variants: ['A', 'B'].map((id) => ({
    id,
    label: id,
    weight: 50,
    content: [{ blockType: 'a', body: id }],
  })),
}
const active = { ...draft, state: 'active' } as Experiment
test('weighted assignment is independent and stable for each experiment', () => {
  const pairs = new Set<string>()
  let a = 0
  for (let n = 0; n < 10000; n++) {
    const visitor = 'visitor' + n
    const x = choose(active, visitor)!.id
    assert.equal(x, choose({ ...active }, visitor)!.id)
    if (x === 'A') a++
    pairs.add(x + choose({ ...active, id: 2 }, visitor)!.id)
  }
  assert.equal(pairs.size, 4)
  assert.ok(a > 4700 && a < 5300)
})
test('preview, draft, paused and finished states resolve the expected variant', () => {
  assert.equal(choose(draft, 'v'), undefined)
  assert.equal(choose(draft, 'v', 'B')?.id, 'B')
  assert.equal(choose({ ...active, state: 'paused' }, 'v')?.id, 'A')
  for (let n = 0; n < 100; n++)
    assert.equal(
      choose({ ...active, state: 'finished', winner: 'B' }, String(n))?.id,
      'B',
    )
})
test('validates transitions, weights, IDs and nested content', () => {
  const valid = (d: Experiment, prev?: Experiment, finish = false) =>
    validateExperiment(d, prev, new Set(['a']), finish)
  valid(draft)
  valid(active, draft)
  for (const bad of [
    [{ ...draft.variants[0], weight: 90 }],
    [draft.variants[0], draft.variants[0]],
    [
      {
        ...draft.variants[0],
        weight: 100,
        content: [{ blockType: 'a', items: [{ blockType: 'abPlacement' }] }],
      },
    ],
  ])
    assert.throws(() => valid({ ...draft, variants: bad }))
  assert.throws(() =>
    valid({ ...active, variants: [...active.variants].reverse() }, active),
  )
  assert.throws(() =>
    valid({ ...active, state: 'finished', winner: 'C' }, active, true),
  )
  assert.throws(() =>
    valid({ ...active, state: 'finished', winner: 'B' }, active),
  )
  assert.throws(() => valid({ ...active, tenant: 'other' }, active))
  assert.ok(containsPlacement([{ children: [{ blockType: 'abPlacement' }] }]))
})
test('duplication preserves relationships and JSON while generating new row IDs', async () => {
  const r = {
    id: '1',
    blockType: 'a',
    items: [{ id: '2' }],
    article: 45,
    opaque: { id: 33 },
  }
  const c = await copyRow(r, schemas)
  assert.notEqual(c.id, r.id)
  assert.notEqual(c.items[0].id, '2')
  assert.equal(c.article, 45)
  assert.deepEqual(c.opaque, { id: 33 })
  assert.equal(r.items[0].id, '2')
})
test('tickets expire and bind the visitor to the signed observation', () => {
  const t = {
    experiment: 1,
    variant: 'B',
    occurrence: 'r',
    page: 2,
    tenant: 't',
    goal: 'click',
    visitor: pseudonym('secret', 'v'),
    expires: 100,
  }
  const token = sign(t, 'secret')
  assert.deepEqual(verify(token, 'v', 'secret', 90), t)
  for (const value of [token + 'x', token + '.more', '#'])
    assert.equal(verify(value, 'v', 'secret', 0), null)
  assert.equal(verify(token, 'v', 'secret', 101), null)
  assert.equal(verify(token, 'other', 'secret', 1), null)
})
test('a new block flows through the layout, variants, fallback and host renderer', async () => {
  const { blockExperiments } = await import('payload-block-experiments')
  const { renderLayout } = await import('payload-block-experiments/render')
  const { options, pages } = await import('../example/model')
  const future = {
    slug: 'quote',
    fields: [{ name: 'quotation', type: 'text' as const }],
  }
  const registry = [...options.blocks, future]
  const plugin = blockExperiments({ ...options, blocks: registry })
  const cfg = await plugin({ collections: [pages] } as any)
  const host = cfg.collections!.find((c) => c.slug === 'pages')!
  const layout = host.fields.find((f: any) => f.name === 'layout') as any
  const exp = cfg.collections!.find((c) => c.slug === 'block-experiments')!
  const variants = exp.fields.find((f: any) => f.name === 'variants') as any
  assert.deepEqual(
    layout.blocks.map((b: any) => b.slug),
    [...registry.map((b) => b.slug), 'abPlacement'],
  )
  assert.deepEqual(
    variants.fields.find((f: any) => f.name === 'content').blocks,
    registry,
  )
  assert.deepEqual(
    layout.blocks.at(-1).fields.find((f: any) => f.name === 'fallback').blocks,
    registry,
  )
  const row = { blockType: 'quote', quotation: 'Hello' }
  const seen: any[] = []
  await renderLayout({
    rows: [{ blockType: 'abPlacement', id: 'row', experiment: 1 }],
    context: { title: 'Example page' },
    load: async () => ({
      ...draft,
      state: 'finished',
      winner: 'B',
      variants: [{ id: 'B', label: 'B', weight: 100, content: [row] }],
    }),
    page: 2,
    visitor: 'v',
    secret: 's',
    consentCookie: 'yes',
    endpoint: '/events',
    preload: (blocks, ctx) => {
      assert.deepEqual(blocks, [row])
      return ctx
    },
    render: (b, c, i) => {
      seen.push([b, c.title, i])
      return b.quotation
    },
  })
  assert.deepEqual(seen, [[row, 'Example page', 0]])
})

test('block experiments work without tenant or optional page experiments and use configurable text goals', async () => {
  const { blockExperiments } = await import('payload-block-experiments')
  const { options, pages } = await import('../example/model')
  const singleTenantOptions = {
    ...options, scopeOf: undefined, manageAccess: undefined, readAccess: undefined,
    canManage: undefined, canManagePage: undefined, canPlace: undefined,
  }
  const configured = await blockExperiments(singleTenantOptions)({ collections: [pages] } as any)
  const experiment = configured.collections!.find((c) => c.slug === 'block-experiments')!
  const names = experiment.fields.filter((field: any) => 'name' in field).map((field: any) => field.name)
  assert.equal(names.includes('tenant'), false)
  assert.equal(names.includes('location'), false)
  assert.deepEqual(await experiment.access?.read?.({ req: { user: null } } as any),
    { state: { in: ['active', 'paused', 'finished'] } })
  assert.equal(await experiment.access?.update?.({ req: { user: null } } as any), false)
  assert.equal(await experiment.access?.update?.({ req: { user: { id: 1 } } } as any), true)
  assert.throws(() => blockExperiments({ ...singleTenantOptions, scopeOf: options.scopeOf })({ collections: [pages] } as any), /access callbacks/)
  const goal = experiment.fields.find((field: any) => field.name === 'goal') as any
  assert.equal(goal.type, 'text')
  assert.equal(goal.admin.components.Field.path, 'payload-block-experiments/admin#GoalField')
  const configuredPages = configured.collections!.find((c) => c.slug === 'pages')!
  assert.equal(configuredPages.fields.some((field: any) => field.name === '_abVariantOf'), false)
  assert.equal(configured.collections!.some((c) => c.slug === 'page-experiment-runs'), false)
})

test('optional page modules work with single-tenant authorization defaults', async () => {
  const { pageExperiments, pageExperimentRuns } = await import('payload-block-experiments')
  const { options, pages } = await import('../example/model')
  const singleTenant = { ...options, scopeOf: undefined, canManagePage: undefined }
  const configured = await pageExperiments(singleTenant)({ collections: [pages] } as any)
  const withRuns = await pageExperimentRuns(singleTenant)(configured)
  assert.ok(withRuns.collections!.some(c => c.slug === 'page-experiment-runs'))
  assert.throws(() => pageExperiments({ ...singleTenant, scopeOf: options.scopeOf }), /canManagePage/)
  assert.throws(() => pageExperimentRuns({ ...singleTenant, scopeOf: options.scopeOf }), /canManagePage/)
})

test('audience admission uses independent deterministic participation, exclusion and variant draws', async () => {
  const { eligible } = await import('payload-block-experiments/core')
  const a = {
    ...active,
    audience: {
      device: 'mobile',
      locale: 'en',
      campaign: 'spring',
      avoidPageTest: true,
      exclusionGroup: 'pair',
      groupHalf: 'first' as const,
      participation: 20,
    },
  }
  const context = { device: 'mobile', locale: 'en', campaign: 'spring' }
  const b = {
    ...a,
    id: 2,
    audience: {
      ...a.audience,
      participation: 100,
      groupHalf: 'second' as const,
    },
  }
  let admitted = 0
  for (let i = 0; i < 10000; i++) {
    const visitor = String(i)
    if (eligible(a, visitor, context)) {
      admitted++
      assert.equal(eligible(b, visitor, context), false)
      assert.equal(
        eligible(a, visitor, { ...context, pageExperiment: true }),
        false,
      )
    }
  }
  assert.ok(admitted > 900 && admitted < 1100)
  assert.equal(eligible(a, 'visitor', { ...context, device: 'desktop' }), false)
})

test('ten placements share one batched public experiment read', async () => {
  const { renderLayout } = await import('payload-block-experiments/render')
  let reads = 0
  const rows = Array.from({ length: 10 }, (_, i) => ({
    blockType: 'abPlacement',
    id: String(i),
    experiment: (i % 2) + 1,
  }))
  const rendered = await renderLayout({
    rows,
    context: {},
    page: 1,
    visitor: 'fixture',
    secret: 'secret',
    consentCookie: 'yes',
    endpoint: '/observe',
    render: (row) => row.body,
    loadMany: async (ids) => {
      reads++
      assert.deepEqual(ids, [1, 2])
      return ids.map((id) => ({ ...active, id }))
    },
  })
  assert.equal(rendered.length, 10)
  assert.equal(reads, 1)
})


test('visitor statistics distinguish absolute and relative lift and handle missing data', async () => {
  const { summarizeExperiment } = await import('../packages/payload-block-experiments/src/statistics')
  const result = summarizeExperiment([
    { id: 'A', weight: 50, visitors: 1000, convertedVisitors: 100 },
    { id: 'B', weight: 50, visitors: 1000, convertedVisitors: 150 },
  ])!
  const [a, b] = result.variants
  assert.equal(result.control, 'A')
  assert.equal(result.exposureImbalance, false)
  assert.equal(a.rate, .1)
  assert.ok(Math.abs(b.difference! - .05) < 1e-12)
  assert.ok(Math.abs(b.relativeLift! - .5) < 1e-12)
  assert.ok(a.interval!.lower < .1 && a.interval!.upper > .1)
  assert.ok(b.differenceInterval!.lower > 0 && b.differenceInterval!.upper > .05)
  assert.equal(a.differenceInterval, null)
  const empty = summarizeExperiment([
    { id: 'A', weight: 50, visitors: 0, convertedVisitors: 0 },
    { id: 'B', weight: 50, visitors: 5, convertedVisitors: 5 },
  ])!
  assert.equal(empty.variants[0].interval, null)
  assert.equal(empty.variants[1].relativeLift, null)
  assert.ok(empty.variants[1].interval!.upper <= 1)
  assert.equal(summarizeExperiment([{ id: 'A', weight: 100, visitors: 1, convertedVisitors: 2 }]), null)
})

test('exposure allocation diagnostic detects substantial discrepancies without declaring an assignment failure', async () => {
  const { summarizeExperiment } = await import('../packages/payload-block-experiments/src/statistics')
  assert.equal(summarizeExperiment([
    { id: 'A', weight: 50, visitors: 900, convertedVisitors: 0 },
    { id: 'B', weight: 50, visitors: 100, convertedVisitors: 0 },
  ])!.exposureImbalance, true)
  assert.equal(summarizeExperiment([
    { id: 'A', weight: 90, visitors: 900, convertedVisitors: 0 },
    { id: 'B', weight: 10, visitors: 100, convertedVisitors: 0 },
  ])!.exposureImbalance, false)
  const zero = summarizeExperiment([
    { id: 'A', weight: 50, visitors: 100, convertedVisitors: 0 },
    { id: 'B', weight: 50, visitors: 100, convertedVisitors: 100 },
  ])!
  assert.equal(zero.variants[1].relativeLift, null)
  assert.ok(zero.variants[0].interval!.lower >= 0)
  assert.ok(zero.variants[1].interval!.upper <= 1)
})


test('factorial design expands all combinations with deterministic whole-percent allocations', async () => {
  const { planFactorial } = await import('../packages/payload-block-experiments/src/factorial')
  const factors = [{ key: 'headline', levels: ['A', 'B'] }, { key: 'cta', levels: ['X', 'Y', 'Z'] }]
  const plan = planFactorial(factors)
  assert.equal(plan.length, 6)
  assert.equal(plan.reduce((n, c) => n + c.weight, 0), 100)
  assert.deepEqual(plan[0], { levels: { headline: 'A', cta: 'X' }, weight: 17 })
  assert.equal(new Set(plan.map(c => JSON.stringify(c.levels))).size, 6)
  assert.throws(() => planFactorial(factors, 5))
  assert.throws(() => planFactorial([{ key: 'constructor', levels: ['a', 'b'] }, factors[1]]))
  assert.throws(() => planFactorial([factors[0], factors[0]]))
})


test('native page assignment is sticky, order-independent and leaves remaining traffic on control', async () => {
  const { selectPageVariant } = await import('../packages/payload-block-experiments/src/page-routing')
  const variants = [
    { bucket: 'b', rewritePath: '/variant-b', passPercentage: 30 },
    { bucket: 'c', rewritePath: '/variant-c', passPercentage: 20 },
  ]
  const counts = { b: 0, c: 0, control: 0 }
  for (let i = 0; i < 2000; i++) {
    const visitor = 'visitor-' + i
    const selected = await selectPageVariant('host/page', visitor, variants)
    const repeated = await selectPageVariant('host/page', visitor, [...variants].reverse())
    assert.equal(selected?.bucket, repeated?.bucket)
    counts[(selected?.bucket || 'control') as keyof typeof counts]++
  }
  assert.ok(counts.b > 500 && counts.b < 700)
  assert.ok(counts.c > 300 && counts.c < 500)
  assert.ok(counts.control > 850 && counts.control < 1150)
  const all = [{ ...variants[0], passPercentage: 100 }]
  assert.equal((await selectPageVariant('host/page', 'v', all))?.bucket, 'b')
  assert.equal(await selectPageVariant('host/page', 'v', [{ ...all[0], passPercentage: 0 }]), undefined)
  for (const rewritePath of ['//evil.example', '/%2fexample', '/..', '/a/%2e%2e/b', '/a?x=1', '/a%5cb'])
    assert.equal(await selectPageVariant('host/page', 'v', [{ ...all[0], rewritePath }]), undefined)
  assert.equal(await selectPageVariant('host/page', 'v', [...all, variants[1]]), undefined)
  assert.equal(await selectPageVariant('host/page', 'v', [variants[0], variants[0]]), undefined)
})


test('page runs snapshot weights, preserve assignment on resume and serve a winner without measuring', async () => {
  const { startPageRun, transitionPageRun, resolvePageRun } = await import('../packages/payload-block-experiments/src/page-run')
  const definition = { id: 'run-1', tenant: 'north', goal: 'booking', control: 'A',
    variants: [{ id: 'A', pageID: '1', path: '/original', weight: 50 },
      { id: 'B', pageID: '2', path: '/alternate', weight: 50 }] }
  const run = startPageRun({ ...definition, variants: [...definition.variants].reverse() }, 100)
  assert.equal(run.variants[0].id, 'A')
  const singleTenantRun = startPageRun({ ...definition, tenant: undefined }, 100)
  assert.equal(singleTenantRun.tenant, undefined)
  assert.equal(run.windowDays, 7)
  const noControlTraffic = startPageRun({ ...definition, variants: [
    { id: 'B', pageID: '2', path: '/alternate', weight: 100 },
    { id: 'A', pageID: '1', path: '/original', weight: 0 },
  ] }, 101)
  assert.equal(noControlTraffic.variants[0].id, 'A')
  assert.equal(noControlTraffic.variants[0].weight, 0)
  definition.variants[0].weight = 100
  assert.equal(run.variants[0].weight, 50)
  assert.ok(Object.isFrozen(run.variants[0]))
  const first = await resolvePageRun(run, 'visitor')
  assert.equal(first.measure, true)
  const paused = transitionPageRun(run, { type: 'pause' }, 110)
  assert.deepEqual(await resolvePageRun(paused, 'visitor'), { variant: run.variants[0], measure: false })
  const resumed = transitionPageRun(paused, { type: 'resume' }, 120)
  assert.deepEqual(await resolvePageRun(resumed, 'visitor'), first)
  const finished = transitionPageRun(resumed, { type: 'finish', winner: 'B' }, 130)
  assert.equal(finished.endedAt, 130)
  assert.deepEqual(await resolvePageRun(finished, 'visitor'), { variant: run.variants[1], measure: false })
  assert.throws(() => transitionPageRun(finished, { type: 'resume' }, 140))
  assert.throws(() => transitionPageRun(run, { type: 'finish', winner: 'C' }, 140))
  assert.throws(() => transitionPageRun(run, { type: 'pause' }, 99))
  assert.throws(() => startPageRun(definition, 100))
})


test('page run persistence is opt-in and installs private storage, editorial guards and endpoints', async () => {
  const { pageExperiments, pageExperimentRuns } = await import('payload-block-experiments')
  const { options, pages } = await import('../example/model')
  const base = { collections: [pages] } as any
  assert.throws(() => pageExperimentRuns(options)(base), /Register pageExperiments/)
  const configured = await pageExperiments(options)(base)
  const withRuns = await pageExperimentRuns(options)(configured)
  const storage = withRuns.collections!.find(c => c.slug === 'page-experiment-runs')!
  assert.ok(storage.admin?.hidden)
  assert.equal(storage.access?.read?.({} as any), false)
  assert.equal(storage.access?.create?.({} as any), false)
  assert.equal(storage.access?.update?.({} as any), false)
  assert.equal(storage.access?.delete?.({} as any), false)
  const fields = storage.fields.filter(f => 'name' in f).map(f => f.name)
  for (const name of ['runID', 'root', 'state', 'revision', 'enrolledPages', 'snapshot'])
    assert.ok(fields.includes(name))
  const ledger = withRuns.collections!.find(c => c.slug === 'page-run-observations')!
  assert.equal(ledger.access?.create?.({} as any), false)
  assert.ok(ledger.fields.some(f => 'name' in f && f.name === 'key'))
  const page = withRuns.collections!.find(c => c.slug === options.pages)!
  assert.ok(page.fields.some(f => 'name' in f && f.name === 'abPageRunPanel'))
  assert.ok(page.hooks?.beforeDelete?.length)
  assert.ok(page.hooks?.beforeChange?.length)
  assert.ok(withRuns.endpoints?.some(e => e.path === '/page-runs/start'))
  assert.ok(withRuns.endpoints?.some(e => e.path === '/page-runs/:id/transition'))
  assert.ok(withRuns.endpoints?.some(e => e.path === '/page-runs/observe'))
  assert.ok(withRuns.endpoints?.some(e => e.path === '/page-runs/by-page/:id'))
  assert.throws(() => pageExperimentRuns(options)(withRuns), /already registered/)
})


test('persisted page run delivery resolves current document identity and fails closed on scope or publication changes', async () => {
  const { startPageRun, transitionPageRun, projectPageRunRoute, selectPageRunRoute, resolvePageRun } =
    await import('../packages/payload-block-experiments/src/page-run')
  const run = startPageRun({ id: 'run-routing', tenant: 'north', goal: 'booking', control: 'A',
    variants: [{ id: 'A', pageID: '1', path: '/original', weight: 50 },
      { id: 'B', pageID: '2', path: '/alternate', weight: 50 }] }, 100)
  const pages = [
    { id: '1', path: '/original', tenant: 'north', original: null },
    { id: '2', path: '/alternate', tenant: 'north', original: '1' },
  ]
  const route = projectPageRunRoute(run, pages)!
  assert.equal(route.controlPath, '/original')
  for (let i = 0; i < 100; i++) {
    const visitor = 'v-' + i
    const resolved = await resolvePageRun(run, visitor)
    assert.deepEqual(await selectPageRunRoute(route, visitor), { path: resolved.variant.path, variant: resolved.variant.id, measure: true })
  }
  const paused = transitionPageRun(run, { type: 'pause' }, 110)
  assert.deepEqual(await selectPageRunRoute(projectPageRunRoute(paused, pages)!, 'v'), { path: '/original', variant: undefined, measure: false })
  const finished = transitionPageRun(paused, { type: 'finish', winner: 'B' }, 120)
  const renamed = [pages[0], { ...pages[1], path: '/renamed' }]
  assert.deepEqual(await selectPageRunRoute(projectPageRunRoute(finished, renamed)!, 'v'), { path: '/renamed', variant: 'B', measure: false })
  assert.deepEqual(await selectPageRunRoute(projectPageRunRoute(finished, [pages[0]])!, 'v'), { path: '/original', variant: undefined, measure: false })
  const foreign = [pages[0], { ...pages[1], tenant: 'south' }]
  assert.deepEqual(await selectPageRunRoute(projectPageRunRoute(run, foreign)!, 'v'), { path: '/original', variant: undefined, measure: false })
  assert.equal(projectPageRunRoute(run, [pages[1]]), null)
})


test('page-run tickets are signed, visitor-bound, short-lived and tamper evident', async () => {
  const { signPageRunTicket, verifyPageRunTicket, pseudonym } = await import('../packages/payload-block-experiments/src/core')
  const secret = 'test-secret'
  const visitor = 'visitor-123'
  const ticket = {
    runID: 'run-1', variant: 'variant-b', page: 'page-2',
    tenant: 'north', goal: 'booking-click',
    visitor: pseudonym(secret, visitor), expires: 10_000,
  }
  const signed = signPageRunTicket(ticket, secret)
  assert.deepEqual(verifyPageRunTicket(signed, visitor, secret, 9_000), ticket)
  assert.equal(verifyPageRunTicket(signed, 'another-visitor', secret, 9_000), null)
  assert.equal(verifyPageRunTicket(signed, visitor, 'wrong-secret', 9_000), null)
  assert.equal(verifyPageRunTicket(signed, visitor, secret, 10_000), null)
  assert.equal(verifyPageRunTicket(signed + 'x', visitor, secret, 9_000), null)
  const tooLong = signPageRunTicket({ ...ticket, expires: 9_000 + 91 * 86400000 }, secret)
  assert.equal(verifyPageRunTicket(tooLong, visitor, secret, 9_000), null)
  const unscoped = signPageRunTicket({ ...ticket, tenant: undefined }, secret)
  assert.equal(verifyPageRunTicket(unscoped, visitor, secret, 9_000)?.tenant, undefined)
})
