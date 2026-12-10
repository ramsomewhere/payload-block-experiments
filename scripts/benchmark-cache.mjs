import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { performance } from 'node:perf_hooks'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const { Client } = createRequire(require.resolve('@payloadcms/db-postgres'))('pg')
const origin = new URL(process.env.NEXT_PUBLIC_SERVER_URL || 'http://127.0.0.1:3100')
const database = process.env.BENCH_DATABASE_URL
const password = process.env.DEMO_PASSWORD
const count = Number(process.env.BENCH_REQUESTS || 100)
const concurrency = (process.env.BENCH_CONCURRENCY || '1,20').split(',').map(Number)
assert(database && password, 'Use a disposable seeded database and set BENCH_DATABASE_URL and DEMO_PASSWORD')
assert(Number.isSafeInteger(count) && count > 0)
assert(concurrency.every((size) => Number.isSafeInteger(size) && size >= 1 && size <= count))

const db = new Client({ connectionString: database })
const prefix = 'bench-' + randomUUID().slice(0, 8)
let token

async function api(path, method = 'GET', body) {
  const response = await fetch(new URL('/api' + path, origin), {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'JWT ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok)
    throw Error(`${method} ${path} ${response.status}: ${(await response.text()).slice(0, 500)}`)
  return response.json()
}

async function fixture(tenant, location, active) {
  const slug = [prefix, tenant, active ? 'active' : 'public'].join('/')
  const { doc: page } = await api('/pages', 'POST', {
    slug,
    title: tenant + ' fixture',
    tenant,
    location,
    layout: [
      { blockType: 'copy', body: tenant + ' control' },
      { blockType: 'copy', body: tenant + ' ordinary copy' },
    ],
    _status: 'published',
  })
  if (active) {
    const { experiment: id } = await api('/block-experiments/placement', 'POST', {
      action: 'create',
      page: page.id,
      row: page.layout[0].id,
      version: page.updatedAt,
    })
    const path = '/block-experiments/' + id
    const current = await api(path + '?depth=0')
    current.variants[1].content[0].body = tenant + ' treatment'
    await api(path, 'PATCH', { variants: current.variants })
    const draft = await api('/pages/' + page.id + '?draft=true&depth=0')
    await api('/pages/' + page.id, 'PATCH', { layout: draft.layout, _status: 'published' })
    const experiment = await api(path + '?depth=0')
    const { usages } = await api(path + '/results')
    await api(path + '/transition', 'POST', {
      state: 'active',
      version: experiment.updatedAt,
      pages: usages.map(({ id }) => String(id)).sort(),
    })
  }
  return { path: '/' + slug, tenant, active }
}

async function queryCount() {
  const { rows } = await db.query(`
    select coalesce(sum(calls), 0)::text as count
    from pg_stat_statements
    where dbid = (select oid from pg_database where datname = current_database())
      and query ~* '^ *(select|with|insert|update|delete)[[:space:]]'
      and query not ilike '%pg_stat_statements%'
  `)
  return Number(rows[0].count)
}

async function fetchPage(page, rsc, visitor) {
  const started = performance.now()
  const response = await fetch(new URL(page.path, origin), {
    redirect: 'error',
    headers: {
      Cookie: 'ab-visitor=' + visitor,
      ...(rsc ? { RSC: '1' } : {}),
    },
  })
  const ttfb = performance.now() - started
  const body = await response.text()
  const duration = performance.now() - started
  assert.equal(response.status, 200, page.path)
  assert.match(response.headers.get('content-type') || '', rsc ? /text\/x-component/ : /text\/html/)
  assert(body.includes(page.tenant + ' ordinary copy'), page.path)
  if (page.active) assert.match(response.headers.get('cache-control') || '', /no-store/)
  return { ttfb, duration, cacheControl: response.headers.get('cache-control') }
}

function percentile(values, fraction) {
  const sorted = values.slice().sort((a, b) => a - b)
  return Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2))
}

async function measure(name, pages, rsc, parallelism) {
  const before = await queryCount()
  const started = performance.now()
  const samples = []
  let next = 0
  await Promise.all(Array.from({ length: parallelism }, async () => {
    const visitor = randomUUID()
    for (let index = next++; index < count; index = next++) {
      samples.push(await fetchPage(pages[index % pages.length], rsc, visitor))
    }
  }))
  const elapsed = performance.now() - started
  const queries = (await queryCount()) - before
  return {
    name, concurrency: parallelism, requests: count, queries,
    queriesPerRequest: Number((queries / count).toFixed(2)),
    ttfbMedianMs: percentile(samples.map(({ ttfb }) => ttfb), 0.5),
    ttfbP95Ms: percentile(samples.map(({ ttfb }) => ttfb), 0.95),
    latencyP95Ms: percentile(samples.map(({ duration }) => duration), 0.95),
    requestsPerSecond: Number((count / (elapsed / 1000)).toFixed(1)),
    cacheControl: [...new Set(samples.map(({ cacheControl }) => cacheControl))],
  }
}

await db.connect()
try {
  await queryCount()
  const session = await api('/users/login', 'POST', { email: 'admin@example.test', password })
  token = session.token
  assert(token, 'The seeded fixture admin must return a session token')
  const ordinary = [await fixture('north', 'east', false), await fixture('south', 'hq', false)]
  const active = [await fixture('north', 'east', true), await fixture('south', 'hq', true)]
  await new Promise((resolve) => setTimeout(resolve, 1200))
  for (const page of [...ordinary, ...active]) {
    for (const rsc of [false, true]) await fetchPage(page, rsc, randomUUID())
  }
  const results = []
  for (const parallelism of concurrency) {
    results.push(
      await measure('ordinary HTML', ordinary, false, parallelism),
      await measure('ordinary RSC', ordinary, true, parallelism),
      await measure('active HTML', active, false, parallelism),
      await measure('active RSC', active, true, parallelism),
      await measure('mixed HTML', [ordinary[0], active[1], ordinary[1], active[0]], false, parallelism),
    )
  }
  console.log(JSON.stringify({ node: process.version, results }, null, 2))
} finally {
  await db.end()
}
