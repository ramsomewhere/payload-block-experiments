import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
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

test('a shared CTA keeps its assignment, measures a click and releases B', async ({
  request,
  page,
}) => {
  await login(request)
  const slug = 'hike-' + randomUUID().slice(0, 8)
  const hero = { blockType: 'copy', body: 'Plan a weekend hike' }
  const parent = await makePage(request, slug, [
    hero,
    { blockType: 'booking', label: 'Open bookings' },
  ])
  const id = await wrap(request, parent.id, 1)
  const { variants } = await experiment(request, id)
  variants[1].content[0].label = 'Check availability'
  for (const v of variants) v.weight = 50
  await apiCall(request, base + '/' + id, 'PATCH', { variants })
  await publish(request, parent.id)
  await transition(request, id, 'active')
  await makePage(request, slug + '/sub', [
    hero,
    { blockType: 'abPlacement', experiment: id },
  ])
  const cta = page.locator('[data-ab-goal="booking-click"]')
  await page.goto('/' + slug)
  await expect(page.getByRole('heading', { name: hero.body })).toBeVisible()
  await expect(cta).toHaveText(/^(Open bookings|Check availability)$/)
  const first = await cta.innerText()
  await page.getByRole('button', { name: 'Allow analytics' }).click()
  const totals = async (key: string) =>
    (await results(request, id)).counts.reduce(
      (sum: number, row: Record<string, number>) => sum + row[key],
      0,
    )
  await expect.poll(() => totals('exposures')).toBe(1)
  await page.getByRole('link', { name: 'Child page' }).click()
  await expect(page).toHaveURL(new RegExp('/' + slug + '/sub$'))
  await expect(cta).toHaveText(first)
  await expect.poll(() => totals('exposures')).toBe(2)
  await cta.click()
  await expect.poll(() => totals('conversions')).toBe(1)
  await transition(request, id, 'finished', variants[1].id)
  for (const path of [slug, slug + '/sub']) {
    await page.goto('/' + path)
    await expect(cta).toHaveText('Check availability')
  }
})
