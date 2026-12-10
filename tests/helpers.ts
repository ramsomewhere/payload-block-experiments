import { expect, type APIRequestContext } from '@playwright/test'
export const base = '/api/block-experiments'
export async function login(api: APIRequestContext, account = 'admin') {
  const r = await api.post('/api/users/login', {
    data: {
      email: account + '@example.test',
      password: process.env.DEMO_PASSWORD,
    },
  })
  expect(r.status()).toBe(200)
}
export async function apiCall(
  api: APIRequestContext,
  url: string,
  method = 'GET',
  data?: any,
) {
  const r = await api.fetch(url, { method, data })
  const text = await r.text()
  expect(r.ok(), method + ' ' + url + ' ' + text.slice(0, 650)).toBeTruthy()
  return text ? JSON.parse(text) : null
}
export async function makePage(
  api: APIRequestContext,
  slug: string,
  layout: any[],
  title = slug,
) {
  return (
    await apiCall(api, '/api/pages', 'POST', {
      title,
      slug,
      tenant: 'north',
      layout,
      _status: 'published',
    })
  ).doc
}
export const savedPage = (api: APIRequestContext, id: number) =>
  apiCall(api, '/api/pages/' + id + '?draft=true&depth=0')
export const experiment = (api: APIRequestContext, id: number) =>
  apiCall(api, base + '/' + id + '?depth=0')
export const results = (api: APIRequestContext, id: number) =>
  apiCall(api, base + '/' + id + '/results')
export async function wrap(
  api: APIRequestContext,
  page: number,
  index: number,
) {
  const p = await savedPage(api, page)
  return (
    await apiCall(api, base + '/placement', 'POST', {
      action: 'create',
      page,
      row: p.layout[index].id,
      version: p.updatedAt,
    })
  ).experiment as number
}
export async function transition(
  api: APIRequestContext,
  id: number,
  state: string,
  winner?: string,
) {
  const e = await experiment(api, id),
    r = await results(api, id)
  return apiCall(api, base + '/' + id + '/transition', 'POST', {
    state,
    version: e.updatedAt,
    winner,
    pages: r.usages.map((p: any) => String(p.id)).sort(),
  })
}
export async function publish(api: APIRequestContext, id: number) {
  const p = await savedPage(api, id)
  return apiCall(api, '/api/pages/' + id, 'PATCH', {
    layout: p.layout,
    _status: 'published',
  })
}
