// Run only against a disposable, freshly installed official Website template.
import { randomUUID } from 'node:crypto'
import { chromium, expect } from '@playwright/test'

const baseURL = process.env.AB_WEBSITE_TEST_URL
const password = process.env.AB_WEBSITE_TEST_PASSWORD
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(baseURL) || !password)
  throw Error(
    'Set AB_WEBSITE_TEST_URL to a disposable local Website server and AB_WEBSITE_TEST_PASSWORD to a test password.',
  )

const browser = await chromium.launch()
const editor = await browser.newContext({ baseURL })
const page = await editor.newPage()
const api = editor.request
const email = 'editor@example.test'
async function request(path, method = 'GET', data) {
  const response = await api.fetch(path, { method, data })
  if (!response.ok()) {
    const body = await response.json().catch(() => ({}))
    throw Error(
      method +
        ' ' +
        path +
        ' ' +
        response.status() +
        ' ' +
        JSON.stringify(body.errors || body.error || '').slice(0, 350),
    )
  }
  return response.json()
}
try {
  const signup = await api.post('/api/users/first-register', {
    data: { email, password, confirmPassword: password, name: 'Demo editor' },
  })
  if (!signup.ok())
    throw Error('Website test requires a fresh, disposable database.')
  await request('/api/users/login', 'POST', { email, password })
  const slug = 'summer-' + randomUUID().slice(0, 8)
  const original = (
    await request('/api/pages', 'POST', {
      title: slug,
      slug,
      hero: { type: 'none' },
      _status: 'published',
      layout: [
        {
          blockType: 'cta',
          links: [
            {
              link: {
                type: 'custom',
                url: '/#contact',
                label: 'Book now',
                appearance: 'default',
              },
            },
          ],
        },
      ],
    })
  ).doc
  const url = '/' + original.slug
  const document = '/api/pages/' + original.id
  console.log('Published a Website CTA')
  await page.goto('/admin/collections/pages/' + original.id)
  await page
    .getByText('Content', { exact: true })
    .first()
    .click({ timeout: 12000 })
  const create = page.getByRole('button', {
    name: 'Create experiment from this block',
  })
  if (!(await create.isVisible()))
    await page
      .locator('.collapsible__toggle--collapsed')
      .first()
      .click({ timeout: 5000 })
  page.once('dialog', (d) => d.accept())
  await create.click({ timeout: 10000 })
  await expect(page.getByRole('link', { name: 'Open experiment' })).toBeVisible(
    { timeout: 12000 },
  )
  const draft = await request(document + '?draft=true&depth=0')
  expect(draft._status).toBe('draft')
  const id = draft.layout[0].experiment
  const endpoint = '/api/block-experiments/' + id
  const experiment = () => request(endpoint + '?depth=0')
  const totals = async (key) =>
    (await request(endpoint + '/results')).counts.reduce(
      (n, row) => n + row[key],
      0,
    )
  const { variants } = await experiment()
  variants[1].content[0].links[0].link.label = 'Check availability'
  await request(endpoint, 'PATCH', { variants })
  const edited = await experiment()
  const winner = edited.variants[1].id
  console.log('Created from an existing block and edited B')
  await page.goto(url + '?preview=1&experiment=' + id + '&variant=' + winner)
  await expect(
    page.getByRole('link', { name: 'Check availability' }),
  ).toBeVisible()
  expect(await totals('exposures')).toBe(0)
  await request(endpoint + '/transition', 'POST', {
    state: 'active',
    version: edited.updatedAt,
    pages: [String(original.id)],
  })
  await request(document, 'PATCH', {
    layout: draft.layout,
    _status: 'published',
  })
  const homeData = {
    title: 'Home',
    slug: 'home',
    hero: { type: 'none' },
    _status: 'published',
    layout: [{ blockType: 'abPlacement', experiment: id }],
  }
  const landing = (await request('/api/pages', 'POST', homeData)).doc
  expect(landing.slug).toBe('home')
  console.log(
    'Previewed B without tracking, activated and reused the test on the homepage',
  )
  const visitor = await browser.newContext({ baseURL })
  const publicPage = await visitor.newPage()
  const response = await publicPage.goto(url)
  expect(response.headers()['cache-control']).toContain('no-store')
  const cta = publicPage.getByRole('link', {
    name: /Book now|Check availability/,
  })
  await expect(cta).toBeVisible()
  const label = await cta.innerText()
  expect(await totals('exposures')).toBe(0)
  await publicPage.goto('/')
  await expect(cta).toHaveText(label)
  await publicPage.goto(url)
  await visitor.addCookies([{ url: baseURL, name: 'ab-consent', value: 'yes' }])
  await publicPage.reload()
  await expect(cta).toHaveText(label)
  await expect.poll(() => totals('visitors')).toBe(1)
  await cta.click()
  await expect.poll(() => totals('convertedVisitors')).toBe(1)
  await page.goto('/admin')
  const panel = page.getByRole('region', { name: 'Experiments', exact: true })
  await panel.getByRole('searchbox').fill(slug)
  await expect(
    panel.locator('a[href$="/block-experiments/' + id + '"]'),
  ).toBeVisible()
  await request(endpoint + '/transition', 'POST', {
    state: 'finished',
    version: (await experiment()).updatedAt,
    winner,
    pages: [String(original.id), String(landing.id)].sort(),
  })
  await publicPage.goto(url)
  await expect(
    publicPage.getByRole('link', { name: 'Check availability' }),
  ).toBeVisible()
  console.log(
    'PASS Website: consent, stable assignment, exposure, conversion, dashboard and winner',
  )
} finally {
  await browser.close()
}
