import { test, expect } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import {
  apiCall,
  base,
  experiment,
  login,
  makePage,
  results,
  savedPage,
} from './helpers'
test('an editor creates from a block, saves B twice, previews, publishes, finishes and detaches it', async ({
  page,
}) => {
  const api = page.request
  await login(api)
  const slug = 'editor-' + randomUUID().slice(0, 8)
  const doc = await makePage(api, slug, [
    { blockType: 'copy', body: 'Initial text' },
  ])
  await page.goto('/admin/collections/pages/' + doc.id)
  const create = page.getByRole('button', {
    name: 'Create experiment from this block',
  })
  await expect(create).toBeEnabled()
  page.once('dialog', (d) => d.dismiss())
  await create.click()
  expect((await savedPage(api, doc.id)).layout[0].blockType).toBe('copy')
  page.once('dialog', (d) => d.accept())
  await create.click()
  await expect(
    page.getByText('Convert winner to a regular block', { exact: true }),
  ).toBeVisible()
  const draft = await savedPage(api, doc.id)
  const id = draft.layout[0].experiment
  expect(draft._status).toBe('draft')
  await page.goto('/admin/collections/block-experiments/' + id)
  // Payload mounts off-screen block fields as the editor scrolls to them.
  await page.getByText('Variant 02', { exact: true }).scrollIntoViewIfNeeded()
  const field = page.locator('input[id*="variants__1__content__0__body"]')
  const save = page.getByRole('button', { name: 'Save', exact: true })
  for (const body of ['First change', 'Edited variant B']) {
    await field.fill(body)
    await save.click()
    await expect
      .poll(async () => (await experiment(api, id)).variants[1].content[0].body)
      .toBe(body)
    await expect(field).toHaveValue(body)
    await expect(page).toHaveURL(new RegExp('/block-experiments/' + id + '$'))
  }
  const preview = page
    .locator('tbody tr')
    .filter({ has: page.getByRole('cell', { name: 'B', exact: true }) })
    .getByRole('link')
  await expect(preview).toBeVisible()
  const tab = await page.context().newPage()
  await tab.goto((await preview.getAttribute('href'))!)
  await expect(
    tab.getByText('Edited variant B', { exact: true }),
  ).toBeVisible()
  expect((await results(api, id)).counts[1].exposures).toBe(0)
  page.on('dialog', (d) => d.accept())
  await page.getByRole('button', { name: 'Activate', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.goto('/admin/collections/pages/' + doc.id)
  await page.getByRole('button', { name: 'Publish changes' }).click()
  await expect
    .poll(
      async () =>
        (await apiCall(api, '/api/pages/' + doc.id + '?depth=0')).layout[0]
          .blockType,
    )
    .toBe('abPlacement')
  await page.goto('/admin/collections/block-experiments/' + id)
  await page.getByRole('combobox', { name: 'Winner', exact: true }).selectOption({ label: 'B' })
  await page.getByRole('button', { name: 'Finish and choose winner' }).click()
  await expect(page.getByText('B (winner)', { exact: true })).toBeVisible()
  await tab.goto('/' + slug)
  await expect(
    tab.getByText('Edited variant B', { exact: true }),
  ).toBeVisible()
  await page.goto('/admin/collections/pages/' + doc.id)
  await page
    .getByRole('button', { name: 'Convert winner to a regular block' })
    .click()
  await expect(
    page.getByRole('button', { name: 'Create experiment from this block' }),
  ).toBeVisible()
  await expect(page.locator('input[id*="layout__0__body"]')).toHaveValue(
    'Edited variant B',
  )
})
test('the conversion goal selector explains app-defined click and business goals', async ({ page }) => {
  const api = page.request
  await login(api)
  const slug = 'goals-' + randomUUID().slice(0, 8)
  const exp = (await apiCall(api, base, 'POST', {
    name: slug,
    state: 'draft',
    tenant: 'north',
    goal: 'booking-click',
    variants: ['A', 'B'].map((label) => ({
      label,
      weight: 50,
      content: [{ blockType: 'copy', body: label }],
    })),
  })).doc
  await page.goto('/admin/collections/block-experiments/' + exp.id)
  const goal = page.getByRole('combobox', { name: /Conversion goal/ })
  await expect(goal).toHaveValue('booking-click')
  await expect(goal.locator('option')).toContainText([
    'Booking link click — Click',
    'Demo request submitted — Server-confirmed',
  ])
  const goalField = page.locator('.bx-goal-field')
  const save = page.getByRole('button', { name: 'Save', exact: true })
  await expect(goal).toBeEnabled()
  await expect(goalField.getByText(/add data-ab-goal=/)).toBeVisible()
  await goal.selectOption('demo-requested')
  await expect(goal).toHaveValue('demo-requested')
  await expect(goalField.getByText(/recordBusinessGoal/)).toBeVisible()
  await expect(goalField.getByText(/add data-ab-goal=/)).toHaveCount(0)
  await save.click()
  await expect.poll(async () => (await experiment(api, exp.id)).goal).toBe('demo-requested')
  await page.reload()
  await expect(goal).toBeEnabled()
  await expect(goal).toHaveValue('demo-requested')
  await expect(goalField.getByText(/recordBusinessGoal/)).toBeVisible()
  await mkdir('artifacts/screenshots', { recursive: true })
  await goalField.screenshot({ path: 'artifacts/screenshots/conversion-goal-field.png' })

  await goal.selectOption('booking-click')
  await expect(goal).toHaveValue('booking-click')
  await expect(goalField.getByText(/add data-ab-goal=/)).toBeVisible()
  await expect(goalField.getByText(/recordBusinessGoal/)).toHaveCount(0)
  await save.click()
  await expect.poll(async () => (await experiment(api, exp.id)).goal).toBe('booking-click')
  await page.reload()
  await expect(goal).toBeEnabled()
  await expect(goal).toHaveValue('booking-click')
})

test('the native selector inserts an existing active experiment', async ({
  page,
}) => {
  const api = page.request
  await login(api)
  const slug = 'reuse-' + randomUUID().slice(0, 8)
  const doc = await makePage(api, slug, [
    { blockType: 'copy', body: 'First' },
  ])
  const exp = (
    await apiCall(api, base, 'POST', {
      name: slug,
      state: 'draft',
      tenant: 'north',
      goal: 'booking-click',
      variants: ['A', 'B'].map((label) => ({
        label,
        weight: 50,
        content: [{ blockType: 'copy', body: label }],
      })),
    })
  ).doc
  await apiCall(api, base + '/' + exp.id + '/transition', 'POST', {
    state: 'active',
    version: exp.updatedAt,
    pages: [],
  })
  await page.goto('/admin/collections/pages/' + doc.id)
  await page.getByRole('button', { name: 'Add Layout', exact: true }).click()
  await page.getByText('A/B Experiment', { exact: true }).last().click()
  const select = page
    .locator('#field-layout__1__experiment')
    .getByRole('combobox')
  await select.fill(slug)
  await page
    .getByText(slug + ' · active', { exact: true })
    .last()
    .click()
  await page.getByRole('button', { name: 'Save Draft', exact: true }).click()
  await expect
    .poll(async () => (await savedPage(api, doc.id)).layout[1]?.experiment)
    .toBe(exp.id)
  await expect(
    page.getByRole('link', { name: 'Open experiment' }),
  ).toHaveAttribute('href', '/admin/collections/block-experiments/' + exp.id)
})


test('the native page panel creates a zero-traffic draft and links back to the control', async ({ page }) => {
  await login(page.request)
  const original = await makePage(page.request, 'page-editor-' + randomUUID().slice(0, 8), [
    { blockType: 'copy', body: 'Original page content' },
  ])
  await page.goto('/admin/collections/pages/' + original.id)
  const panel = page.getByRole('region', { name: 'Page experiments' })
  await expect(panel.getByText('Control traffic')).toBeVisible()
  await panel.getByRole('button', { name: 'Create variant' }).click()
  await expect.poll(() => new URL(page.url()).pathname).not.toBe('/admin/collections/pages/' + original.id)
  await expect(panel.locator('a[href="/admin/collections/pages/' + original.id + '"]')).toHaveText(original.title)
  await mkdir('artifacts/screenshots', { recursive: true })
  await panel.screenshot({
    path: 'artifacts/screenshots/page-variants-panel.png',
    style: '.doc-controls { visibility: hidden }',
  })
  const id = new URL(page.url()).pathname.split('/').at(-1)!
  const variant = await apiCall(page.request, '/api/pages/' + id + '?draft=true&depth=0')
  expect(variant._abVariantOf).toBe(original.id)
  expect(variant._abPassPercentage).toBe(0)
  expect(variant._status).toBe('draft')
  await expect(panel.getByRole('button', { name: 'Create variant' })).toHaveCount(0)
})


test('the native page run panel captures real results and manages a run', async ({ page, baseURL }) => {
  test.skip(process.env.ENABLE_PAGE_EXPERIMENT_RUNS !== '1', 'Requires opt-in page run migration')
  const api = page.request
  await login(api)
  const original = await makePage(api, 'page-run-admin-' + randomUUID().slice(0, 8), [
    { blockType: 'booking', label: 'Book now' },
  ])
  const variant = await apiCall(api, '/api/_ab/duplicate', 'POST', {
    collectionSlug: 'pages', docId: original.id,
  })
  await apiCall(api, '/api/pages/' + variant.id, 'PATCH', {
    title: 'Page run variant', _abPassPercentage: 50, _status: 'published',
  })
  await page.goto('/admin/collections/pages/' + original.id)
  const panel = page.getByRole('region', { name: 'Page experiment runs' })
  await expect(panel.getByText('Control', { exact: true })).toBeVisible()
  await panel.getByRole('button', { name: 'Start experiment' }).click()
  await expect(panel.getByText('Collecting results')).toBeVisible()
  const report = await apiCall(api, '/api/page-runs/by-page/' + original.id)
  expect(report.run.state).toBe('active')

  // Choose a stable visitor assigned to the alternative, then capture a real exposure and click.
  const { resolvePageRun } = await import('../packages/payload-block-experiments/src/page-run')
  let visitor = randomUUID()
  for (let i = 0; i < 100; i++) {
    const assignment = await resolvePageRun(report.run, visitor)
    if (assignment.variant.pageID === String(variant.id)) break
    visitor = randomUUID()
  }
  expect((await resolvePageRun(report.run, visitor)).variant.pageID).toBe(String(variant.id))
  await page.context().addCookies([
    { name: 'ab-visitor', value: visitor, url: baseURL! },
    { name: 'ab-consent', value: 'yes', url: baseURL! },
  ])
  await page.goto('/' + original.slug)
  await expect(page.getByRole('heading', { name: 'Page run variant' })).toBeVisible()
  const endpoint = '/api/page-runs/' + report.run.id
  await expect.poll(async () => {
    const result = await apiCall(api, endpoint + '/results')
    return result.counts.find((row: any) => row.id === String(variant.id))?.exposures
  }).toBe(1)
  await page.getByRole('link', { name: 'Book now' }).click()
  await expect(page).toHaveURL(/\/bookings/)
  await expect.poll(async () => {
    const result = await apiCall(api, endpoint + '/results')
    return result.counts.find((row: any) => row.id === String(variant.id))?.convertedVisitors
  }).toBe(1)

  // Reopen the editor so the captured screenshot shows persisted, real metrics.
  await page.goto('/admin/collections/pages/' + original.id)
  const resultsPanel = page.getByRole('region', { name: 'Page experiment runs' })
  await expect(resultsPanel.getByText('Collecting results')).toBeVisible()
  await expect(resultsPanel.getByText('Exploratory visitor-level estimates', { exact: false })).toBeVisible()
  await expect(resultsPanel.getByText('1', { exact: true }).first()).toBeVisible()
  await mkdir('artifacts/screenshots', { recursive: true })
  await resultsPanel.screenshot({
    path: 'artifacts/screenshots/page-run-panel.png',
    style: '.doc-controls { visibility: hidden }',
  })

  await resultsPanel.getByRole('button', { name: 'Pause run' }).click()
  await expect(resultsPanel.getByText('Traffic paused')).toBeVisible()
  await resultsPanel.getByRole('button', { name: 'Resume run' }).click()
  await expect(resultsPanel.getByText('Collecting results')).toBeVisible()
  page.once('dialog', dialog => dialog.accept())
  await resultsPanel.getByRole('button', { name: 'Finish & release winner' }).click()
  await expect(resultsPanel.getByRole('heading', { name: 'Winner released' })).toBeVisible()
  await expect(resultsPanel.getByText(/is now serving all visitors/)).toBeVisible()
})
