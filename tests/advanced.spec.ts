import { test, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import {
  apiCall,
  base,
  experiment,
  login,
  makePage,
  publish,
  results,
  transition,
  wrap,
} from './helpers'
import { randomUUID } from 'node:crypto'
import { selectPageVariant } from 'payload-block-experiments/middleware'

test('compares authenticated variants, credits a later form submission, reports placement rates and restores a live variant', async ({
  request,
  browser,
  baseURL,
}) => {
  await login(request)
  const slug = 'audience-' + randomUUID()
  const page = await makePage(request, slug, [
    { blockType: 'copy', body: 'Original' },
    { blockType: 'copy', body: 'Other test' },
  ], 'Demo landing page')
  const id = await wrap(request, page.id, 0)
  const otherId = await wrap(request, page.id, 1)
  await apiCall(request, base + '/' + otherId, 'PATCH', {
    goal: 'demo-requested',
  })
  await transition(request, otherId, 'active')
  const exp = await experiment(request, id)
  exp.variants[1].content[0].body = 'Challenger'
  await apiCall(request, base + '/' + id, 'PATCH', {
    variants: exp.variants,
    goal: 'demo-requested',
    audience: {
      device: 'desktop',
      locale: 'en',
      campaign: 'spring',
      participation: 100,
    },
  })
  await publish(request, page.id)
  await transition(request, id, 'active')
  const ctx = await browser.newContext({ baseURL })
  await ctx.addCookies([
    { name: 'ajs_anonymous_id', value: 'segment-test-visitor', url: baseURL! },
  ])
  const visitor = await ctx.newPage()
  await visitor.goto('/' + slug)
  await visitor.getByText('Allow analytics').click()
  await expect(visitor.getByText('Original', { exact: true })).toBeVisible()
  expect(
    (await results(request, id)).counts.every((c: any) => c.exposures === 0),
  ).toBeTruthy()
  await visitor.goto('/' + slug + '?utm_campaign=spring')
  await expect
    .poll(async () => (await results(request, id)).breakdown.length)
    .toBeGreaterThan(0)
  await visitor.getByRole('link', { name: 'Request a demo' }).click()
  await visitor.getByRole('button', { name: 'Submit request' }).click()
  await expect(visitor.getByRole('status')).toHaveText('Request received')
  expect(
    (await results(request, otherId)).counts.some(
      (r: any) => r.conversions === 1,
    ),
  ).toBeTruthy()
  const report = await results(request, id)
  expect(report.breakdown.filter((r: any) => r.conversions === 1)).toHaveLength(
    2,
  )
  expect(
    report.counts.find((v: any) => v.convertedVisitors === 1).visitors,
  ).toBe(1)
  const editor = await browser.newContext({
    storageState: await request.storageState(),
    baseURL,
  })
  const admin = await editor.newPage()
  await admin.goto('/admin/collections/block-experiments/' + id)
  await expect(admin.locator('iframe')).toHaveCount(0)
  await admin.setViewportSize({ width: 390, height: 844 })
  const performance = admin.getByRole('region', {
    name: 'Variant performance table',
  })
  await expect(
    performance.getByRole('cell', { name: 'A', exact: true }),
  ).toBeVisible()
  expect(
    await performance.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1)
  await mkdir('artifacts/screenshots', { recursive: true })
  await admin.setViewportSize({ width: 1280, height: 850 })
  await admin.getByRole('region', { name: 'Experiment results', exact: true }).screenshot({
    path: 'artifacts/screenshots/experiment-results.png',
    style: '.doc-controls { visibility: hidden }',
  })
  await admin.getByRole('button', { name: 'Compare variants' }).click()
  await expect(
    admin
      .frameLocator('iframe[title="Right variant preview"]')
      .getByText('Challenger', { exact: true }),
  ).toBeVisible()
  await admin.locator('.bx-compare').screenshot({
    path: 'artifacts/screenshots/compare-variants.png',
  })
  await admin.getByLabel('Viewport').selectOption('1280')
  await expect(admin.locator('iframe').first()).toHaveAttribute('width', '1280')
  await admin.getByText('Results by page and placement').click()
  await expect(
    admin.getByRole('cell', { name: 'All placements' }),
  ).toBeVisible()
  await transition(request, id, 'finished', exp.variants[1].id)
  await visitor.goto('/' + slug)
  await expect(visitor.getByText('Challenger', { exact: true })).toBeVisible()
  await admin.reload()
  await admin.getByLabel('Restore variant').selectOption(exp.variants[0].id)
  await admin
    .getByLabel('Reason', { exact: true })
    .fill('Restore the original copy')
  admin.once('dialog', (d) => d.accept())
  await admin.getByRole('button', { name: 'Roll back release' }).click()
  await expect
    .poll(async () => (await results(request, id)).servedVariant)
    .toBe(exp.variants[0].id)
  await visitor.reload()
  await expect(visitor.getByText('Original', { exact: true })).toBeVisible()
  const closed = await results(request, id)
  expect(closed.winner).toBe(exp.variants[1].id)
  expect(closed.releases.at(-1).reason).toBe('Restore the original copy')
  expect(closed.counts).toEqual(report.counts)
  await ctx.close()
  await editor.close()
})

test('reserves an exclusion group half atomically and warns about co-located experiments', async ({
  request,
}) => {
  await login(request)
  const p = await makePage(request, 'conflicts-' + randomUUID(), [
    { blockType: 'copy', body: 'First' },
    { blockType: 'copy', body: 'Second' },
  ])
  const ids = [await wrap(request, p.id, 0), await wrap(request, p.id, 1)]
  await publish(request, p.id)
  const exclusionGroup = 'pair-' + randomUUID()
  for (const id of ids)
    await apiCall(request, base + '/' + id, 'PATCH', {
      audience: { exclusionGroup, groupHalf: 'first' },
    })
  await transition(request, ids[0], 'active')
  const e = await experiment(request, ids[1])
  const activate = await request.post(base + '/' + e.id + '/transition', {
    data: { state: 'active', version: e.updatedAt, pages: [String(p.id)] },
  })
  expect(activate.status()).toBe(409)
  await apiCall(request, base + '/' + e.id, 'PATCH', {
    audience: { exclusionGroup, groupHalf: 'second' },
  })
  await transition(request, e.id, 'active')
  expect((await results(request, e.id)).usages[0].otherExperiments).toBe(1)
  const locked = await request.patch(base + '/' + e.id, {
    data: { audience: { participation: 0 } },
  })
  expect(locked.ok()).toBeFalsy()
})

test('page-level exclusion covers returning original and treatment buckets', async ({
  request,
  browser,
  baseURL,
}) => {
  await login(request)
  const slug = 'page-test-' + randomUUID()
  const p = await makePage(request, slug, [
    { blockType: 'copy', body: 'Control' },
  ])
  const id = await wrap(request, p.id, 0)
  const e = await experiment(request, id)
  e.variants[0].weight = 0
  e.variants[1].weight = 100
  e.variants[1].content[0].body = 'Treatment'
  await apiCall(request, base + '/' + id, 'PATCH', {
    audience: { avoidPageTest: true },
    variants: e.variants,
  })
  await publish(request, p.id)
  await transition(request, id, 'active')
  const variant = await apiCall(request, '/api/_ab/duplicate', 'POST', {
    collectionSlug: 'pages',
    docId: p.id,
  })
  await apiCall(request, '/api/pages/' + variant.id, 'PATCH', {
    title: 'Page treatment',
    _abPassPercentage: 50,
    _status: 'published',
  })
  expect(
    (await results(request, id)).usages.some((u: any) => u.pageTest),
  ).toBeTruthy()
  for (const bucket of ['original', variant.slug]) {
    const ctx = await browser.newContext({ baseURL })
    const key = new URL(baseURL!).host + '/' + slug
    const choices = [{ bucket: String(variant.id), rewritePath: '/' + variant.slug, passPercentage: 50 }]
    const wantsVariant = bucket !== 'original'
    let visitor = randomUUID()
    for (let i = 0; i < 100 && Boolean(await selectPageVariant(key, visitor, choices)) !== wantsVariant; i++)
      visitor = randomUUID()
    expect(Boolean(await selectPageVariant(key, visitor, choices))).toBe(wantsVariant)
    await ctx.addCookies([
      { name: 'ab-visitor', value: visitor, url: baseURL! },
      { name: 'ab-consent', value: 'yes', url: baseURL! },
    ])
    await expect.poll(async () => {
      const response = await ctx.request.get('/' + slug, { headers: { RSC: '1' } })
      const body = await response.text()
      return response.headers()['cache-control']?.includes('no-store') &&
        body.includes('Control') && !body.includes('"ticket"')
    }).toBe(true)
    const page = await ctx.newPage()
    await page.goto('/' + slug)
    await expect(
      page.getByRole('heading', {
        name: bucket === 'original' ? slug : 'Page treatment',
        exact: true,
      }),
    ).toBeVisible()
    await expect(page.getByText('Control', { exact: true })).toBeVisible()
    expect((await ctx.request.get('/' + variant.slug)).status()).toBe(404)
    await ctx.close()
  }
  expect(
    (await results(request, id)).counts.every((c: any) => c.exposures === 0),
  ).toBeTruthy()
})
