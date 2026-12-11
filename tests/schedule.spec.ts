import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { apiCall, experiment, login, makePage, publish, wrap } from './helpers'

test.skip(
  process.env.ENABLE_EXPERIMENT_SCHEDULING !== '1',
  'Requires experiment scheduling',
)
const execute = promisify(execFile)
const future = (minutes: number) => new Date(Date.now() + minutes * 60_000)
const tick = async (kind: 'block' | 'page', target: number, minutes: number) =>
  execute(process.execPath, [
    '--import',
    'tsx',
    'tests/schedule-tick.ts',
    kind,
    String(target),
    future(minutes).toISOString(),
  ])

test('an editor schedules block traffic, and the worker starts and pauses without choosing a winner', async ({
  page,
  request,
}) => {
  const api = page.request
  await login(api)
  const doc = await makePage(api, 'schedule-' + randomUUID(), [
    { blockType: 'copy', body: 'Control' },
  ])
  const id = await wrap(api, doc.id, 0)
  await publish(api, doc.id)
  const url = '/api/_ab/schedules/block/' + id
  expect((await request.get(url)).status()).toBe(401)
  await page.goto('/admin/collections/block-experiments/' + id)
  const panel = page.locator('details').filter({ hasText: 'Schedule traffic' })
  await panel.locator('summary').click()
  const local = (date: Date) =>
    page.evaluate((iso) => {
      const d = new Date(iso)
      return new Date(+d - d.getTimezoneOffset() * 60_000)
        .toISOString()
        .slice(0, 16)
    }, date.toISOString())
  await panel.getByLabel('Start at').fill(await local(future(5)))
  await panel.getByLabel('End at').fill(await local(future(15)))
  await panel.getByRole('button', { name: 'Save schedule' }).click()
  await expect(panel.getByRole('status')).toContainText('Start scheduled')
  expect((await apiCall(api, url)).schedule.status).toBe('waiting')
  expect((await experiment(api, id)).state).toBe('draft')
  await tick('block', id, 6)
  expect((await experiment(api, id)).state).toBe('active')
  await tick('block', id, 16)
  const stopped = await experiment(api, id)
  expect(stopped.state).toBe('paused')
  expect(stopped.winner).toBeFalsy()
  expect((await apiCall(api, url)).schedule.status).toBe('completed')
})

test('page schedules use the reviewed traffic and end by pausing only their own run', async ({
  request,
}) => {
  test.skip(
    process.env.ENABLE_PAGE_EXPERIMENT_RUNS !== '1',
    'Requires page runs',
  )
  await login(request)
  const root = await makePage(request, 'scheduled-run-' + randomUUID(), [
    { blockType: 'booking', label: 'Book' },
  ])
  const other = await apiCall(request, '/api/_ab/duplicate', 'POST', {
    collectionSlug: 'pages',
    docId: root.id,
  })
  await apiCall(request, '/api/pages/' + other.id, 'PATCH', {
    title: 'Other',
    _abPassPercentage: 50,
    _status: 'published',
  })
  await apiCall(request, '/api/_ab/schedules/page/' + root.id, 'POST', {
    action: 'save',
    startAt: future(5).toISOString(),
    endAt: future(15).toISOString(),
    goal: 'demo-requested',
    windowDays: 7,
    variants: [root.id, other.id].map((pageID) => ({ pageID, weight: 50 })),
  })
  const current = () => apiCall(request, '/api/page-runs/by-page/' + root.id)
  expect((await current()).run).toBeNull()
  await tick('page', root.id, 6)
  const first = await current()
  expect(first.run.state).toBe('active')
  expect(first.run.goalSource).toBe('business')
  await tick('page', root.id, 16)
  const last = await current()
  expect(last.run.id).toBe(first.run.id)
  expect(last.run.state).toBe('paused')
  expect(last.run.winner).toBeNull()
})
