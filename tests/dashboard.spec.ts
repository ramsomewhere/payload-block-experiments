import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { apiCall, base, login, makePage } from './helpers'

const endpoint = '/api/block-experiments-dashboard'

test('the dashboard filters experiments within the signed-in tenant and links to results', async ({
  page,
  request,
}) => {
  expect((await request.get(endpoint)).status()).toBe(401)
  await login(request)
  const name = 'dashboard-' + randomUUID().slice(0, 8)
  for (const tenant of ['north', 'south']) {
    await apiCall(request, base, 'POST', {
      name: name + '-' + tenant,
      tenant,
      state: 'draft',
      goal: 'booking-click',
      variants: ['A', 'B'].map((label) => ({
        label,
        weight: 50,
        content: [{ blockType: 'copy', body: label }],
      })),
    })
  }
  await login(page.request, 'ana')
  const { rows } = await apiCall(page.request, endpoint)
  const matches = rows.filter((row: { name: string }) =>
    row.name.startsWith(name),
  )
  expect(matches.map((row: { name: string }) => row.name)).toEqual([
    name + '-north',
  ])
  await page.goto('/admin')
  const panel = page.getByRole('region', { name: 'Experiments', exact: true })
  await panel.getByRole('searchbox').fill(name)
  const link = panel.getByRole('link', { name: new RegExp(name) })
  await expect(link).toHaveCount(1)
  await expect(link).toContainText('Booking link click')
  await panel.getByRole('button', { name: /^Active,/ }).click()
  await expect(panel.getByText('No matching experiments')).toBeVisible()
  await panel.getByRole('button', { name: /^Draft,/ }).click()
  await expect(link).toHaveAttribute(
    'href',
    '/admin/collections/block-experiments/' + matches[0].id,
  )
  await link.click()
  await expect(
    page
      .getByRole('region', { name: 'Experiment results', exact: true })
      .getByText('Exposed visitors', { exact: true }),
  ).toBeVisible()
})

test('past runs on one page link to their own results and cannot change current traffic', async ({
  page,
}) => {
  test.skip(
    process.env.ENABLE_PAGE_EXPERIMENT_RUNS !== '1',
    'Requires page runs',
  )
  const api = page.request
  await login(api)
  const original = await makePage(api, 'history-' + randomUUID().slice(0, 8), [
    { blockType: 'booking', label: 'Book' },
  ])
  const variant = await apiCall(api, '/api/_ab/duplicate', 'POST', {
    collectionSlug: 'pages',
    docId: original.id,
  })
  await apiCall(api, '/api/pages/' + variant.id, 'PATCH', {
    title: 'Alternate',
    _abPassPercentage: 50,
    _status: 'published',
  })
  const start = () =>
    apiCall(api, '/api/page-runs/start', 'POST', {
      root: original.id,
      goal: 'booking-click',
      variants: [original.id, variant.id].map((pageID) => ({
        pageID,
        weight: 50,
      })),
    })
  const prior = await start()
  await apiCall(api, '/api/page-runs/' + prior.run.id + '/transition', 'POST', {
    type: 'finish',
    revision: prior.revision,
    winner: prior.run.control,
  })
  const current = await start()
  await page.goto('/admin')
  const dashboard = page.getByRole('region', {
    name: 'Experiments',
    exact: true,
  })
  await dashboard.getByRole('searchbox').fill(prior.run.id)
  await dashboard
    .getByRole('link', { name: new RegExp(original.title) })
    .click()
  const panel = page.getByRole('region', { name: 'Page experiment runs' })
  await expect(panel.getByText('PAST RUN')).toBeVisible()
  await expect(
    panel.getByText(prior.run.id.slice(0, 8), { exact: true }),
  ).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Pause run' })).toHaveCount(0)
  await panel.getByRole('link', { name: 'View current run' }).click()
  await expect(
    panel.getByText(current.run.id.slice(0, 8), { exact: true }),
  ).toBeVisible()
  await expect(panel.getByRole('button', { name: 'Pause run' })).toBeVisible()
})
