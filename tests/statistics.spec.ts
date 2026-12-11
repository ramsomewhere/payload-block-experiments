import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { login, makePage, apiCall, wrap, transition, publish } from './helpers'

test('advanced cohorts count assignment before exposure and stay private, opt-in and off the public client', async ({
  page,
  request,
  baseURL,
  browser,
}) => {
  test.skip(process.env.ENABLE_ADVANCED_STATS !== '1')
  await login(page.request)
  const original = await makePage(
    page.request,
    'stats-' + randomUUID().slice(0, 8),
    [{ blockType: 'booking', label: 'Book a visit' }],
  )
  const id = await wrap(page.request, original.id, 0)
  const endpoint = '/api/_ab/statistics/block/' + id
  const report = () => apiCall(page.request, endpoint)
  expect((await request.get(endpoint)).status()).toBe(401)
  await transition(page.request, id, 'active')
  await publish(page.request, original.id)
  const ctx = await browser.newContext({ baseURL })
  try {
    const url = '/' + original.slug + '?utm_campaign=summer'
    await ctx.request.get(url)
    expect((await report()).daily).toHaveLength(0)
    await ctx.addCookies([{ name: 'ab-consent', value: 'yes', url: baseURL! }])
    // SSR alone is an assignment. An API client does not run IntersectionObserver.
    await expect
      .poll(async () => {
        await ctx.request.get(url)
        return (await report()).daily.length
      })
      .toBe(1)
    const assigned = await report()
    expect(
      assigned.variants.reduce((n: number, v: any) => n + v.exposures, 0),
    ).toBe(0)
    expect(assigned.segments.map((r: any) => r.value)).toEqual(
      expect.arrayContaining(['summer', 'en', 'desktop']),
    )
    const visitor = await ctx.newPage()
    const js: string[] = []
    visitor.on('response', (r) => {
      if (r.request().resourceType() === 'script') js.push(r.url())
    })
    await visitor.goto(url)
    await visitor.getByRole('link', { name: 'Book a visit' }).click()
    await expect
      .poll(async () => (await report()).daily[0].convertedVisitors)
      .toBe(1)
    const totals = await report()
    expect(totals.daily[0].assigned).toBe(1)
    expect(totals.warnings).toEqual([])
    expect(JSON.stringify(totals)).not.toContain('"visitor":')
    for (const script of js) {
      const src = await (await ctx.request.get(script)).text()
      expect(
        src.includes('Minimum increase (pp)') ||
          src.includes('Sequential comparisons'),
      ).toBe(false)
    }
    let queries = 0
    page.on('request', (req) => {
      if (req.url().includes(endpoint)) queries++
    })
    await page.goto('/admin/collections/block-experiments/' + id)
    const open = page.getByText('Advanced statistics', { exact: true })
    await expect(open).toBeVisible()
    expect(queries).toBe(0)
    await open.click()
    await expect(
      page.getByRole('heading', { name: 'Assignment quality' }),
    ).toBeVisible()
    await page.getByText('Sample size and duration', { exact: true }).click()
    await expect(page.getByLabel('Minimum increase (pp)')).toBeVisible()
    await page.getByLabel('New assignments per day').fill('2000')
    await expect(page.locator('.bx-adv-plan')).toContainText('days')
    await page.setViewportSize({ width: 1440, height: 1900 })
    await page.locator('.bx-adv-disclosure').evaluate((el) =>
      el.scrollIntoView({ block: 'center', behavior: 'instant' }),
    )
    await page
      .locator('.bx-adv-disclosure')
      .screenshot({ path: 'artifacts/screenshots/statistics-030.png' })
    await transition(page.request, id, 'paused')
    expect((await report()).warnings.join(' ')).toContain('follow-up')
    await login(request, 'bea')
    expect((await request.get(endpoint)).ok()).toBe(false)
  } finally {
    await ctx.close()
  }
})

test('a confirmed form submission credits its full-page run exactly once', async ({
  request: api,
  page,
  baseURL,
}) => {
  test.skip(process.env.ENABLE_PAGE_EXPERIMENT_RUNS !== '1')
  await login(api)
  const original = await makePage(
    api,
    'confirmed-' + randomUUID().slice(0, 8),
    [{ blockType: 'booking', label: 'Contact us' }],
  )
  const variant = await apiCall(api, '/api/_ab/duplicate', 'POST', {
    collectionSlug: 'pages',
    docId: original.id,
  })
  await apiCall(api, '/api/pages/' + variant.id, 'PATCH', {
    title: 'Alternative',
    _abPassPercentage: 0,
    _status: 'published',
  })
  const start = await apiCall(api, '/api/page-runs/start', 'POST', {
    root: original.id,
    goal: 'demo-requested',
    variants: [original.id, variant.id].map((pageID) => ({
      pageID,
      weight: 50,
    })),
  })
  const path = '/api/page-runs/' + start.run.id
  const totals = async (key: string) =>
    (await apiCall(api, path + '/results')).counts.reduce(
      (n: number, v: any) => n + v[key],
      0,
    )
  await page
    .context()
    .addCookies([{ name: 'ab-consent', value: 'yes', url: baseURL! }])
  await page.goto('/' + original.slug)
  await expect.poll(() => totals('visitors')).toBe(1)
  expect(await totals('conversions')).toBe(0)
  await page.getByRole('link', { name: 'Request a demo' }).click()
  await page.getByRole('button', { name: 'Submit request' }).click()
  await expect(page.getByRole('status')).toHaveText('Request received')
  await expect.poll(() => totals('conversions')).toBe(1)
  await apiCall(page.request, '/api/demo-requests', 'POST', {
    topic: 'product',
  })
  expect(await totals('conversions')).toBe(1)
  if (process.env.ENABLE_ADVANCED_STATS === '1') {
    const report = await apiCall(
      api,
      '/api/_ab/statistics/page/' + start.run.id,
    )
    expect(report.daily[0]).toMatchObject({ assigned: 1, convertedVisitors: 1 })
    expect(report.warnings).toEqual([])
  }
})
