import { randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { choose } from 'payload-block-experiments/core'
import { apiCall, base, experiment, login, makePage, publish, transition, wrap } from './helpers'

test('public HTML and RSC are reusable while tickets and previews stay private', async ({ request: api, playwright, baseURL }) => {
  await login(api)
  const prefix = 'cache-' + randomUUID().slice(0, 8)
  const north = await makePage(api, prefix + '/north', [{ blockType: 'copy', body: 'North control' }])
  const { doc: south } = await apiCall(api, '/api/pages', 'POST', {
    slug: prefix + '/south',
    title: 'South public fixture',
    tenant: 'south',
    layout: [{ blockType: 'copy', body: 'South public content' }],
    _status: 'published',
  })
  const northPath = '/' + north.slug
  const southPath = '/' + south.slug
  const anonymous = await playwright.request.newContext({ baseURL })
  const rsc = { RSC: '1' }

  try {
    for (const [path, content] of [[northPath, 'North control'], [southPath, 'South public content']]) {
      for (const headers of [{}, rsc]) {
        const response = await anonymous.get(path, { headers })
        expect(response.status()).toBe(200)
        expect(response.headers()['cache-control']).toContain('s-maxage=')
        expect(response.headers()['set-cookie']).toBeUndefined()
        expect(response.headers().vary).toMatch(/\bRSC\b/)
        expect(response.headers()['content-type']).toContain('RSC' in headers ? 'text/x-component' : 'text/html')
        expect(await response.text()).toContain(content)
      }
    }

    const id = await wrap(api, north.id, 0)
    const draft = await experiment(api, id)
    draft.variants[1].content[0].body = 'North treatment'
    await apiCall(api, base + '/' + id, 'PATCH', { variants: draft.variants })
    await publish(api, north.id)
    expect((await anonymous.get(northPath)).headers()['cache-control']).toContain('s-maxage=')
    await transition(api, id, 'active')
    await expect.poll(async () =>
      (await anonymous.get(northPath)).headers()['cache-control'],
    ).toContain('no-store')

    const visitorIDs = draft.variants.map(({ id: variant }: { id: string }) => {
      let visitor: string
      do visitor = randomUUID()
      while (choose({ ...draft, state: 'active' }, visitor)?.id !== variant)
      return visitor
    })
    const privateResponses = await Promise.all(visitorIDs.map((visitor: string) =>
      anonymous.get(northPath, { headers: { ...rsc, Cookie: 'ab-visitor=' + visitor } }),
    ))
    const tickets: string[] = []
    for (const [index, response] of privateResponses.entries()) {
      expect(response.status()).toBe(200)
      expect(response.headers()['cache-control']).toContain('no-store')
      expect(response.headers()['content-type']).toContain('text/x-component')
      const body = await response.text()
      expect(body).toContain(draft.variants[index].content[0].body)
      expect(body).not.toContain(draft.variants[1 - index].content[0].body)
      expect(body).not.toContain('South public content')
      const ticket = /"ticket":"([\w-]+\.[\w-]+)"/.exec(body)?.[1]
      expect(ticket).toBeTruthy()
      const claims = JSON.parse(Buffer.from(ticket!.split('.')[0], 'base64url').toString())
      expect(claims).toMatchObject({
        experiment: id,
        tenant: 'north',
        variant: draft.variants[index].id,
      })
      tickets.push(ticket!)
    }
    expect(tickets[0]).not.toBe(tickets[1])
    const replay = await anonymous.post(base + '/observe', {
      headers: { Cookie: 'ab-visitor=' + visitorIDs[1] + '; ab-consent=yes' },
      data: { kind: 'exposure', ticket: tickets[0] },
    })
    expect(replay.status()).toBe(400)
    for (const [index, ticket] of tickets.entries()) {
      const observation = await anonymous.post(base + '/observe', {
        headers: { Cookie: 'ab-visitor=' + visitorIDs[index] + '; ab-consent=yes' },
        data: { kind: 'exposure', ticket },
      })
      expect(observation.status()).toBe(204)
    }

    const southResponse = await anonymous.get(southPath, {
      headers: { ...rsc, 'x-ab-visitor': visitorIDs[0], 'x-ab-page-test': '1' },
    })
    expect(southResponse.headers()['cache-control']).toContain('s-maxage=')
    expect(southResponse.headers()['x-nextjs-cache']).toBe('HIT')
    const southBody = await southResponse.text()
    expect(southBody).toContain('South public content')
    expect(southBody).not.toContain('North treatment')
    expect(southBody).not.toContain('"ticket"')

    const preview = await api.get(northPath + '?preview=1&experiment=' + id + '&variant=' + draft.variants[1].id)
    expect(preview.headers()['cache-control']).toContain('no-store')
    expect(await preview.text()).toContain('North treatment')
    expect((await anonymous.get(northPath + '?preview=1')).status()).toBe(404)
    expect((await anonymous.get('/ab-personalized' + northPath, { headers: rsc })).status()).toBe(404)

    await transition(api, id, 'paused')
    await expect.poll(async () =>
      (await anonymous.get(northPath)).headers()['cache-control'],
    ).toContain('s-maxage=')
    const paused = await anonymous.get(northPath, { headers: rsc })
    const pausedBody = await paused.text()
    expect(pausedBody).toContain('North control')
    expect(pausedBody).not.toContain('"ticket"')
  } finally {
    await anonymous.dispose()
  }
})
