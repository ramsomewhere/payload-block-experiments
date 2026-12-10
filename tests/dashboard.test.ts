import assert from 'node:assert/strict'
import test from 'node:test'
import type { Config, PayloadRequest } from 'payload'
import {
  withExperimentsDashboard,
  pageRunDashboard,
} from '../packages/payload-block-experiments/src/dashboard'
import {
  dashboardList,
  dashboardURL,
  metricTotals,
  rowPath,
} from '../packages/payload-block-experiments/src/dashboard-model'
import type { ResolvedOptions } from '../packages/payload-block-experiments/src/options'

const options = {
  goals: [{ value: 'buy', label: 'Purchase' }],
  pages: 'landing-pages',
  scopeOf: (page: any) => ({ tenant: page.tenant }),
  canManagePage: async (_req: unknown, page: any) => page.owner === 'editor',
} as ResolvedOptions

function setup(user: object | null, enablePages = false) {
  const host = {
    admin: {
      user: 'staff',
      components: {
        beforeDashboard: ['host/Welcome'],
        afterDashboard: ['host/Footer'],
      },
    },
    endpoints: [
      { path: '/host', method: 'get', handler: () => Response.json(true) },
    ],
  } as unknown as Config
  const config = withExperimentsDashboard(host, options)
  const queries: any[] = []
  const req = {
    user,
    payload: {
      collections: enablePages
        ? {
            'page-experiment-runs': {
              config: {
                custom: { pageRunDashboard: pageRunDashboard(options) },
              },
            },
          }
        : {},
      find: async (query: any) => {
        queries.push(query)
        if (query.collection === 'block-experiments')
          return {
            docs: ['draft', 'paused', 'finished', 'active'].map(
              (state, index) => ({
                id: index + 1,
                state,
                name: 'Banner ' + index,
                goal: index ? 'buy' : 'legacy',
                updatedAt: '2026-01-01T00:00:00Z',
                variants: [{ content: 'private' }],
              }),
            ),
          }
        if (query.collection === 'page-experiment-runs')
          return {
            docs: [1, 1, 2, 3, 4, 5].map((root, i) => ({
              root: String(root),
              snapshot: {
                id: 'run-' + i,
                tenant: 'north',
                state: i === 0 ? 'active' : 'finished',
                goal: 'buy',
                updatedAt: 1000,
                variants: [{ path: '/private' }],
              },
            })),
          }
        if (query.collection === 'landing-pages')
          return {
            docs: [1, 2, 3, 4].map((id) => ({
              id,
              title: 'Home ' + id,
              _status: id === 4 ? 'draft' : 'published',
              tenant: id === 2 ? 'south' : 'north',
              owner: id === 3 ? 'other' : 'editor',
            })),
          }
        throw Error('Unexpected collection')
      },
    },
  } as unknown as PayloadRequest
  const endpoint = (config.endpoints || []).find(
    (e) => e.path === '/block-experiments-dashboard',
  )!
  return {
    host,
    config,
    queries,
    req,
    load: async () => await endpoint.handler(req),
  }
}

test('dashboard coexists with existing components and rejects unauthenticated requests before querying', async () => {
  const { host, config, load, queries } = setup(null)
  assert.deepEqual(config.admin?.components?.beforeDashboard, [
    'host/Welcome',
    'payload-block-experiments/admin#ExperimentsDashboard',
  ])
  assert.deepEqual(config.admin?.components?.afterDashboard, ['host/Footer'])
  assert.deepEqual(host.admin?.components?.beforeDashboard, ['host/Welcome'])
  assert.equal((config.endpoints || [])[0].path, '/host')
  assert.equal((await load()).status, 401)
  assert.equal(queries.length, 0)
})

test('lists each readable block state using a single user-scoped projection, without leaking variant data', async () => {
  const { load, queries, req } = setup({ id: 5 })
  const response = await load()
  assert.match(response.headers.get('cache-control')!, /private, no-store/)
  const { rows } = await response.json()
  assert.deepEqual(
    rows.map((r: any) => r.state),
    ['active', 'paused', 'draft', 'finished'],
  )
  assert.equal(queries.length, 1)
  assert.equal(queries[0].overrideAccess, false)
  assert.equal(queries[0].user, req.user)
  assert.equal(queries[0].req, req)
  assert.equal(queries[0].pagination, false)
  assert.equal(queries[0].select.variants, undefined)
  assert.ok(!JSON.stringify(rows).includes('private'))
  assert.equal(rows[0].goalLabel, 'Purchase')
  assert.equal(rows[2].goalLabel, 'legacy')
  assert.equal(
    dashboardURL('/editor', rows[0]),
    '/editor/collections/block-experiments/4',
  )
  assert.deepEqual(
    dashboardList(rows, 'all', ' puRchAse ').map((r) => r.name),
    ['Banner 3', 'Banner 1', 'Banner 2'],
  )
  assert.deepEqual(
    dashboardList(rows, 'paused', 'buy').map((r) => r.name),
    ['Banner 1'],
  )
  assert.deepEqual(dashboardList(rows, 'finished', 'banner 0'), [])
})

test('page runs require a readable, published and manageable root with matching tenant, in two batch reads', async () => {
  const { load, queries, req } = setup({ id: 5 }, true)
  const { rows } = await (await load()).json()
  const runs = rows.filter((row: any) => row.kind === 'page')
  assert.deepEqual(
    runs.map((row: any) => row.id),
    ['run-0', 'run-1'],
  )
  assert.equal(runs[0].name, 'Home 1')
  assert.ok(!JSON.stringify(rows).includes('private'))
  assert.equal(
    dashboardURL('/cms', runs[1]),
    '/cms/collections/landing-pages/1?abRun=run-1#bx-page-runs',
  )
  assert.equal(queries.length, 3)
  const pages = queries.find((q) => q.collection === 'landing-pages')
  assert.equal(pages.overrideAccess, false)
  assert.equal(pages.req, req)
  assert.equal(pages.user, req.user)
  assert.equal(pages.draft, false)
  assert.equal(pages.pagination, false)
  assert.deepEqual(pages.where.id.in, ['1', '2', '3', '4', '5'])
})

test('summary distinguishes missing data and denied metrics from measured zeros', () => {
  const zero = {
    visitors: 0,
    exposures: 0,
    convertedVisitors: 0,
    conversions: 0,
  }
  const measured = {
    visitors: 4,
    exposures: 10,
    convertedVisitors: 1,
    conversions: 2,
  }
  assert.deepEqual(metricTotals([measured, zero]), {
    ...measured,
    rate: '25.00%',
  })
  assert.deepEqual(metricTotals([zero]), { ...zero, rate: '—' })
  assert.equal(metricTotals([]), null)
  assert.equal(
    metricTotals([
      measured,
      { visitors: null, exposures: null, conversions: null },
    ]),
    null,
  )
})

test('row actions only apply to a direct row of the configured blocks field', () => {
  assert.equal(rowPath('layout.0.abRowAction', 'layout'), 'layout.0')
  assert.equal(
    rowPath('tab.content.layout.2.abRowAction', 'tab.content.layout'),
    'tab.content.layout.2',
  )
  assert.equal(
    rowPath(
      'tab.content.layout.2.fallback.0.abRowAction',
      'tab.content.layout',
    ),
    null,
  )
  assert.equal(rowPath('other.layout.2.abRowAction', 'layout'), null)
  assert.equal(rowPath('layout.wrong.abRowAction', 'layout'), null)
})

test('dashboard renders global counts, search and document links, with no false empty state on failure', async () => {
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const { DashboardView, MetricCards } =
    await import('../packages/payload-block-experiments/src/dashboard-view')
  const { rows } = await (await setup({ id: 5 }, true).load()).json()
  const props = { admin: '/staff', refresh() {}, loading: false }
  const markup = renderToStaticMarkup(
    createElement(DashboardView, { ...props, rows }),
  )
  assert.match(markup, /aria-label="Active, 2"/)
  assert.match(markup, /aria-label="All, 6"/)
  assert.match(markup, /type="search"/)
  assert.match(markup, /href="\/staff\/collections\/block-experiments\/4"/)
  assert.match(
    markup,
    /href="\/staff\/collections\/landing-pages\/1\?abRun=run-1#bx-page-runs"/,
  )
  const failure = renderToStaticMarkup(
    createElement(DashboardView, { ...props, error: 'Unavailable' }),
  )
  assert.match(failure, /role="alert"/)
  assert.doesNotMatch(failure, /No experiments|All, 0/)
  assert.equal(
    renderToStaticMarkup(createElement(MetricCards, { counts: [] })),
    '',
  )
  const summary = renderToStaticMarkup(
    createElement(MetricCards, {
      counts: [
        { visitors: 3, exposures: 12, convertedVisitors: 1, conversions: 2 },
      ],
    }),
  )
  assert.match(summary, /Exposed visitors/)
  assert.match(summary, /33.33%/)
  assert.doesNotMatch(summary, /Assigned visitors/)
})
