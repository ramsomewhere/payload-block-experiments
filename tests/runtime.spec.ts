import { test, expect, type BrowserContext } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { selectPageVariant } from 'payload-block-experiments/middleware'
import { choose } from 'payload-block-experiments/core'
import {
  apiCall,
  base,
  experiment,
  login,
  makePage,
  publish,
  results,
  savedPage,
  transition,
  wrap,
} from './helpers'
test('two experiments support shared assignment, measurement, a winner, detachment and a page experiment', async ({
  request: api,
  browser,
  baseURL,
}) => {
  await login(api)
  const slug = 'experiment-' + randomUUID().slice(0, 8)
  const parent = await makePage(api, slug, [
    { blockType: 'booking', label: 'Book A' },
    { blockType: 'copy', body: 'Second original block' },
  ])
  const sub = await makePage(api, slug + '/sub', [
    { blockType: 'copy', body: 'Initial child page' },
  ])
  const ids = [await wrap(api, parent.id, 0), await wrap(api, parent.id, 1)]
  const exp = await experiment(api, ids[0])
  exp.variants[1].content[0].label = 'Book B'
  await apiCall(api, base + '/' + exp.id, 'PATCH', { variants: exp.variants })
  const article = (await apiCall(api, '/api/articles?limit=1')).docs[0]
  const other = await experiment(api, ids[1])
  other.variants[1].content = [{ blockType: 'feature', article: article.id }]
  await apiCall(api, base + '/' + other.id, 'PATCH', {
    variants: other.variants,
  })
  await publish(api, parent.id)
  expect(await (await api.get('/' + slug)).text()).toContain('Book A')
  const anon = await browser.newContext({ baseURL })
  expect((await anon.request.get(base + '/' + exp.id)).ok()).toBeFalsy()
  expect(
    (
      await anon.request.get(
        '/' +
          slug +
          '?preview=1&experiment=' +
          exp.id +
          '&variant=' +
          exp.variants[1].id,
      )
    ).status(),
  ).toBe(404)
  await transition(api, exp.id, 'active')
  await transition(api, other.id, 'active')
  await apiCall(api, '/api/pages/' + sub.id, 'PATCH', {
    layout: [
      { blockType: 'abPlacement', experiment: exp.id },
      { blockType: 'abPlacement', experiment: exp.id },
    ],
    _status: 'published',
  })
  expect(
    (await results(api, exp.id)).usages.map((p: any) => p.id).sort(),
  ).toEqual([parent.id, sub.id].sort())
  const preview = await api.get(
    '/' +
      slug +
      '?preview=1&experiment=' +
      exp.id +
      '&variant=' +
      exp.variants[1].id,
  )
  expect(await preview.text()).toContain('Book B')
  const prefetch = await browser.newContext({ baseURL })
  await prefetch.addCookies([
    { name: 'ab-consent', value: 'yes', url: baseURL! },
  ])
  let firstHTML = ''
  await expect.poll(async () => {
    const response = await prefetch.request.get('/' + slug)
    firstHTML = await response.text()
    return response.headers()['cache-control']
  }).toContain('no-store')
  const assigned = (await prefetch.cookies()).find(
    (c) => c.name === 'ab-visitor',
  )
  expect(assigned?.httpOnly).toBeTruthy()
  expect(firstHTML).toContain(
    choose({ ...exp, state: 'active' }, assigned!.value)!.content[0].label,
  )
  const rsc = await prefetch.request.get('/' + sub.slug, {
    headers: { RSC: '1', 'Next-Router-Prefetch': '1' },
  })
  expect(rsc.ok()).toBeTruthy()
  await prefetch.close()
  const visitors: BrowserContext[] = []
  for (const [ordinal, label] of ['Book A', 'Book B'].entries()) {
    const ctx = await browser.newContext({ baseURL })
    visitors.push(ctx)
    let visitor = randomUUID()
    while (
      choose({ ...exp, state: 'active' }, visitor)?.id !==
        exp.variants[ordinal].id ||
      choose({ ...other, state: 'active' }, visitor)?.id !==
        other.variants[1].id
    )
      visitor = randomUUID()
    await ctx.addCookies([
      { name: 'ab-visitor', value: visitor, url: baseURL! },
    ])
    const html = await ctx.request.get('/' + slug)
    expect(html.headers()['cache-control']).toMatch(/private|no-store/)
    expect(await html.text()).toContain(label)
    const page = await ctx.newPage(),
      errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('/' + slug)
    await expect(page.getByRole('link', { name: label })).toBeVisible()
    await expect(page.getByText(article.title, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Details for ' + slug }).click()
    await expect(
      page.getByText('Explore the schedule for this page.', { exact: true }),
    ).toBeVisible()
    await page.reload()
    await expect(page.getByRole('link', { name: label })).toBeVisible()
    await page.getByRole('link', { name: 'Child page', exact: true }).click()
    await expect(page).toHaveURL(new RegExp('/' + sub.slug + '$'))
    await expect(page.getByRole('link', { name: label })).toHaveCount(2)
    expect(errors).toEqual([])
  }
  expect(
    (await results(api, exp.id)).counts.every((v: any) => v.exposures === 0),
  ).toBeTruthy()
  const page = visitors[0].pages()[0]
  await page.getByText('Allow analytics').click()
  await expect
    .poll(async () => (await results(api, exp.id)).counts[0].exposures)
    .toBe(2)
  await page.reload()
  await page.getByRole('link', { name: 'Book A' }).first().click()
  await expect(page.getByRole('heading', { name: 'Bookings' })).toBeVisible()
  await expect
    .poll(async () => (await results(api, exp.id)).counts[0].conversions)
    .toBe(1)
  const dashboard = await browser.newContext({
    baseURL,
    storageState: await api.storageState(),
  })
  const adminPage = await dashboard.newPage()
  await adminPage.goto('/admin/collections/block-experiments/' + exp.id)
  const variantRow = adminPage
    .getByRole('region', { name: 'Variant performance table' })
    .getByRole('row')
    .filter({ has: adminPage.getByRole('cell', { name: 'A', exact: true }) })
  await expect(variantRow.locator('[data-label="Visitors"]')).toHaveText('1')
  await expect(variantRow.locator('[data-label="Exposures"]')).toHaveText('2')
  await expect(variantRow.locator('[data-label="Conversions"]')).toHaveText('1')
  await expect(
    variantRow.locator('[data-label="Conversions / exposures"]'),
  ).toHaveText('50.0%')
  await dashboard.close()
  await page.goto('/' + sub.slug)
  expect((await results(api, exp.id)).counts[0].exposures).toBe(2)
  await transition(api, exp.id, 'paused')
  await visitors[1].pages()[0].goto('/' + slug)
  await expect(
    visitors[1].pages()[0].getByText('Book A', { exact: true }),
  ).toBeVisible()
  await transition(api, exp.id, 'active')
  await transition(api, exp.id, 'finished', exp.variants[1].id)
  for (const url of [parent.slug, sub.slug]) {
    await page.goto('/' + url)
    await expect(
      page.getByRole('link', { name: 'Book B' }).first(),
    ).toBeVisible()
  }
  const before = await savedPage(api, sub.id)
  await apiCall(api, base + '/placement', 'POST', {
    action: 'detach',
    page: sub.id,
    row: before.layout[0].id,
    version: before.updatedAt,
  })
  const after = await savedPage(api, sub.id)
  expect(after.layout[0].blockType).toBe('booking')
  expect(after.layout[0].id).not.toBe(before.layout[0].id)
  expect(after.layout[1].experiment).toBe(exp.id)
  after.layout[0].label = 'Independent copy'
  await apiCall(api, '/api/pages/' + sub.id, 'PATCH', {
    layout: after.layout,
    _status: 'published',
  })
  await page.goto('/' + sub.slug)
  await expect(page.getByText('Independent copy')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Book B' })).toHaveCount(1)
  expect((await results(api, exp.id)).counts[0]).toMatchObject({
    exposures: 2,
    conversions: 1,
  })
  expect((await api.delete(base + '/' + exp.id)).ok()).toBeFalsy()
  const duplicate = await apiCall(api, '/api/_ab/duplicate', 'POST', {
    collectionSlug: 'pages',
    docId: parent.id,
  })
  await apiCall(api, '/api/pages/' + duplicate.id, 'PATCH', {
    title: 'Alternate page',
    _abPassPercentage: 50,
    _status: 'published',
  })
  const fresh = await browser.newContext({ baseURL })
  // Seed only the shared visitor identity; no FocusReactive assignment cookie.
  let visitor = randomUUID()
  const routeKey = new URL(baseURL!).host + '/' + parent.slug
  const choices = [{ bucket: String(duplicate.id), rewritePath: '/' + duplicate.slug, passPercentage: 50 }]
  for (let attempt = 0; attempt < 100 && !(await selectPageVariant(routeKey, visitor, choices)); attempt++) visitor = randomUUID()
  expect(await selectPageVariant(routeKey, visitor, choices)).toBeDefined()
  await fresh.addCookies([{ name: 'ab-visitor', value: visitor, url: baseURL! }])
  await expect.poll(async () =>
    (await fresh.request.get('/' + parent.slug)).text(),
  ).toContain('Alternate page')
  const alternative = await fresh.newPage()
  await alternative.goto('/' + parent.slug)
  await expect(
    alternative.getByRole('heading', { name: 'Alternate page' }),
  ).toBeVisible()
  await expect(alternative.getByRole('link', { name: 'Book B' })).toBeVisible()
  expect(new URL(alternative.url()).pathname).toBe('/' + parent.slug)
  await expect(alternative.locator('link[rel="canonical"]')).toHaveAttribute(
    'href',
    baseURL + '/' + parent.slug,
  )
  const direct = await fresh.request.get('/' + duplicate.slug)
  expect(direct.status()).toBe(404)
  const original = await browser.newContext({ baseURL })
  let controlVisitor = randomUUID()
  for (let attempt = 0; attempt < 100 && await selectPageVariant(routeKey, controlVisitor, choices); attempt++) controlVisitor = randomUUID()
  expect(await selectPageVariant(routeKey, controlVisitor, choices)).toBeUndefined()
  await original.addCookies([{ name: 'ab-visitor', value: controlVisitor, url: baseURL! }])
  const originalResponse = await original.request.get('/' + parent.slug)
  expect(originalResponse.ok()).toBeTruthy()
  expect(await originalResponse.text()).not.toContain('Alternate page')
  expect(originalResponse.headers()['cache-control']).toContain('private')
  for (const ctx of [...visitors, anon, fresh, original]) await ctx.close()
})
test('concurrent requests and retries preserve drafts and enforce tenant boundaries', async ({
  request: api,
  playwright,
  baseURL,
}) => {
  await login(api)
  const p = await makePage(api, 'permissions-' + randomUUID().slice(0, 8), [
    { blockType: 'copy', body: 'Original' },
  ])
  const body = {
    action: 'create',
    page: p.id,
    row: p.layout[0].id,
    version: p.updatedAt,
  }
  const res = await Promise.all(
    [1, 2].map(() => api.post(base + '/placement', { data: body })),
  )
  const docs = await Promise.all(res.map((r) => r.json()))
  expect(docs[0].experiment).toBeTruthy()
  expect(docs[1].experiment).toBe(docs[0].experiment)
  expect((await savedPage(api, p.id)).layout[0].blockType).toBe('abPlacement')
  expect(
    (await apiCall(api, '/api/pages/' + p.id + '?depth=0')).layout[0].blockType,
  ).toBe('copy')

  const exp = await experiment(api, docs[0].experiment)
  const variants = exp.variants.map((v: any) => ({
    label: v.label,
    weight: v.weight,
    content: v.content.map(({ id, ...rest }: any) => rest),
  }))
  const shared = (
    await apiCall(api, base, 'POST', {
      name: 'Shared tenant experiment',
      state: 'draft',
      tenant: 'north',
      goal: exp.goal,
      variants,
    })
  ).doc
  await transition(api, shared.id, 'active')

  for (const name of ['bea', 'cai']) {
    const actor = await playwright.request.newContext({ baseURL })
    await login(actor, name)
    expect((await actor.get(base + '/' + shared.id)).ok()).toBeFalsy()
    expect(
      (await actor.post(base + '/' + shared.id + '/duplicate', { data: {} })).ok(),
    ).toBeFalsy()
    expect(
      (await actor.patch(base + '/' + shared.id, { data: { name: 'Change' } })).ok(),
    ).toBeFalsy()
    expect(
      (await actor.post(base, {
        data: {
          name: 'Not allowed',
          tenant: 'north',
          state: 'draft',
          goal: exp.goal,
          variants,
        },
      })).ok(),
    ).toBeFalsy()
    expect((await actor.post(base + '/placement', { data: body })).ok()).toBeFalsy()
    await actor.dispose()
  }

  const southPage = (
    await apiCall(api, '/api/pages', 'POST', {
      title: 'Another tenant',
      slug: 'south-' + randomUUID(),
      tenant: 'south',
      _status: 'published',
      layout: [],
    })
  ).doc
  const southEditor = await playwright.request.newContext({ baseURL })
  await login(southEditor, 'bea')
  expect(
    (await southEditor.patch('/api/pages/' + southPage.id, {
      data: { layout: [{ blockType: 'abPlacement', experiment: shared.id }] },
    })).ok(),
  ).toBeFalsy()
  await southEditor.dispose()

  const clone = (
    await apiCall(api, base + '/' + shared.id + '/duplicate', 'POST', {})
  ).doc
  expect(clone.state).toBe('draft')
  expect(clone.id).not.toBe(shared.id)
  expect(clone.variants[0].id).not.toBe(shared.variants[0].id)
  expect(
    (await api.patch(base + '/' + shared.id, {
      data: { variants: [{ ...shared.variants[0], weight: 100 }] },
    })).ok(),
  ).toBeFalsy()
  expect(
    (await api.post(base + '/placement', { data: { ...body, row: 'stale' } })).status(),
  ).toBe(409)
})
test('a page locked by another session rolls back the new experiment', async ({
  request: api,
}) => {
  await login(api)
  const p = await makePage(api, 'lock-' + randomUUID().slice(0, 8), [
    { blockType: 'copy', body: 'Preserve' },
  ])
  const editor = (
    await apiCall(api, '/api/users?where[email][equals]=ana@example.test')
  ).docs[0]
  const lock = (
    await apiCall(api, '/api/payload-locked-documents', 'POST', {
      document: { relationTo: 'pages', value: p.id },
      user: { relationTo: 'users', value: editor.id },
    })
  ).doc
  const name = 'Rollback ' + p.slug
  const data = {
    action: 'create',
    page: p.id,
    row: p.layout[0].id,
    version: p.updatedAt,
    name,
  }
  const response = await api.post(base + '/placement', { data })
  expect(response.ok()).toBeFalsy()
  expect((await savedPage(api, p.id)).layout[0]).toMatchObject({
    id: p.layout[0].id,
    body: 'Preserve',
  })
  expect(
    (
      await apiCall(
        api,
        base + '?where[name][equals]=' + encodeURIComponent(name),
      )
    ).totalDocs,
  ).toBe(0)
  await apiCall(api, '/api/payload-locked-documents/' + lock.id, 'DELETE')
  expect(
    (await apiCall(api, base + '/placement', 'POST', data)).experiment,
  ).toBeTruthy()
})

test('concurrent finish requests preserve one winner and replay is idempotent', async ({
  request: api,
}) => {
  await login(api)
  const exp = (
    await apiCall(api, base, 'POST', {
      name: 'Concurrent finish',
      tenant: 'north',
      state: 'draft',
      goal: 'booking-click',
      variants: ['A', 'B'].map((label) => ({
        label,
        weight: 50,
        content: [{ blockType: 'copy', body: label }],
      })),
    })
  ).doc
  await transition(api, exp.id, 'active')
  const active = await experiment(api, exp.id)
  const url = base + '/' + exp.id + '/transition'
  const choices = active.variants.map((v: any) => ({
    winner: v.id,
    state: 'finished',
    version: active.updatedAt,
    pages: [],
  }))
  const replies = await Promise.all(
    choices.map((data: any) => api.post(url, { data })),
  )
  expect(replies.map((r) => r.status()).sort()).toEqual([200, 409])
  const winner = choices[replies.findIndex((r) => r.status() === 200)]
  const closed = await experiment(api, exp.id)
  expect(closed.winner).toBe(winner.winner)
  expect((await api.post(url, { data: winner })).status()).toBe(200)
  expect((await experiment(api, exp.id)).endedAt).toBe(closed.endedAt)
})


test('native page authoring keeps drafts out of traffic and enforces scope and allocation', async ({ request: api, playwright }) => {
  await login(api)
  const original = await makePage(api, 'native-' + randomUUID().slice(0, 8), [{ blockType: 'copy', body: 'Original' }])
  const create = () => apiCall(api, '/api/_ab/duplicate', 'POST', { collectionSlug: 'pages', docId: original.id })
  const a = await create()
  const b = await create()
  const draft = await savedPage(api, a.id)
  expect(draft._status).toBe('draft')
  expect(draft._abPassPercentage).toBe(0)
  let report = await apiCall(api, '/api/_ab/variants/' + original.id)
  expect(report.controlWeight).toBe(100)
  expect(report.variants).toHaveLength(2)
  await apiCall(api, '/api/pages/' + a.id, 'PATCH', { _abPassPercentage: 60, _status: 'published' })
  const rejected = await api.patch('/api/pages/' + b.id, { data: { _abPassPercentage: 50, _status: 'published' } })
  expect(rejected.status()).toBe(409)
  await apiCall(api, '/api/pages/' + b.id, 'PATCH', { _abPassPercentage: 40, _status: 'published' })
  report = await apiCall(api, '/api/_ab/variants/' + original.id)
  expect(report.controlWeight).toBe(0)
  expect(report.variants.map((v: any) => v.liveWeight).sort((x: number, y: number) => x - y)).toEqual([40, 60])
  expect((await api.post('/api/_ab/duplicate', { data: { collectionSlug: 'pages', docId: a.id } })).status()).toBe(403)
  expect((await api.patch('/api/pages/' + a.id, { data: { _abVariantOf: null } })).status()).toBe(409)
  expect((await api.delete('/api/pages/' + original.id)).status()).toBe(409)
  const foreign = await playwright.request.newContext({ baseURL: process.env.NEXT_PUBLIC_SERVER_URL })
  try {
    await login(foreign, 'bea')
    expect((await foreign.get('/api/_ab/variants/' + original.id)).ok()).toBeFalsy()
    expect((await foreign.post('/api/_ab/duplicate', { data: { collectionSlug: 'pages', docId: original.id } })).ok()).toBeFalsy()
  } finally { await foreign.dispose() }
})


test('persisted page run measures consented exposures and clicks, then releases the winner', async ({ request: api, browser, baseURL }) => {
  test.skip(process.env.ENABLE_PAGE_EXPERIMENT_RUNS !== '1', 'Requires opt-in run collection migration')
  const { resolvePageRun } = await import('payload-block-experiments/core')
  await login(api)
  const original = await makePage(api, 'run-' + randomUUID().slice(0, 8), [{ blockType: 'booking', label: 'Book now' }])
  const alternative = await apiCall(api, '/api/_ab/duplicate', 'POST', { collectionSlug: 'pages', docId: original.id })
  await apiCall(api, '/api/pages/' + alternative.id, 'PATCH', { title: 'Run winner', _abPassPercentage: 0, _status: 'published' })
  const definition = { root: original.id, goal: 'booking-click',
    variants: [{ pageID: original.id, weight: 50 }, { pageID: alternative.id, weight: 50 }] }
  const started = await apiCall(api, '/api/page-runs/start', 'POST', definition)
  const endpoint = '/api/page-runs/' + started.run.id
  expect((await api.post('/api/page-runs/start', { data: definition })).status()).toBe(409)
  expect((await api.patch('/api/pages/' + original.id, { data: { title: 'Blocked edit' } })).status()).toBe(409)
  let visitor = randomUUID()
  for (let i = 0; i < 100 && (await resolvePageRun(started.run, visitor)).variant.pageID !== String(alternative.id); i++)
    visitor = randomUUID()
  expect((await resolvePageRun(started.run, visitor)).variant.pageID).toBe(String(alternative.id))
  const denied = await browser.newContext({ baseURL })
  try {
    await denied.addCookies([{ name: 'ab-visitor', value: visitor, url: baseURL! }])
    const page = await denied.newPage()
    await page.goto('/' + original.slug)
    await expect(page.getByRole('heading', { name: 'Run winner' })).toBeVisible()
    await page.waitForTimeout(500)
    const noConsent = await apiCall(api, endpoint + '/results')
    expect(noConsent.counts.every((c: any) => c.exposures === 0)).toBeTruthy()
  } finally { await denied.close() }
  const ctx = await browser.newContext({ baseURL })
  try {
    await ctx.addCookies([
      { name: 'ab-visitor', value: visitor, url: baseURL! },
      { name: 'ab-consent', value: 'yes', url: baseURL! },
    ])
    const page = await ctx.newPage()
    await page.goto('/' + original.slug)
    await expect(page.getByRole('heading', { name: 'Run winner' })).toBeVisible()
    await expect.poll(async () => {
      const result = await apiCall(api, endpoint + '/results')
      return result.counts.find((c: any) => c.id === String(alternative.id))?.exposures
    }).toBe(1)
    await page.getByRole('link', { name: 'Book now' }).click()
    await expect.poll(async () => {
      const result = await apiCall(api, endpoint + '/results')
      return result.counts.find((c: any) => c.id === String(alternative.id))?.conversions
    }).toBe(1)
    const paused = await apiCall(api, endpoint + '/transition', 'POST', { revision: started.revision, type: 'pause' })
    await expect.poll(async () => (await page.request.get('/' + original.slug)).text()).not.toContain('Run winner')
    expect((await api.post(endpoint + '/transition', { data: { revision: started.revision, type: 'resume' } })).status()).toBe(409)
    const resumed = await apiCall(api, endpoint + '/transition', 'POST', { revision: paused.revision, type: 'resume' })
    await expect.poll(async () => (await page.request.get('/' + original.slug)).text()).toContain('Run winner')
    await apiCall(api, endpoint + '/transition', 'POST', { revision: resumed.revision, type: 'finish', winner: String(alternative.id) })
    const fresh = await browser.newContext({ baseURL })
    try {
      await expect.poll(async () => (await fresh.request.get('/' + original.slug)).text()).toContain('Run winner')
      const response = await fresh.request.get('/' + original.slug)
      expect(response.headers()['cache-control']).toContain('private')
      expect((await fresh.request.get('/' + alternative.slug)).status()).toBe(404)
    } finally { await fresh.close() }
  } finally { await ctx.close() }
})
