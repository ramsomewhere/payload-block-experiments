// Read-only. Run with Node 22+ and optionally --json. No pack or install calls.
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const name = 'payload-block-experiments'
export const queries = [
  name,
  'payload experiments',
  'payload ab testing',
  'payload a/b testing',
  'payload cms ab testing',
  'payloadcms ab testing',
  'payload split testing',
  'payload plugin ab',
  'payload experimentation',
  'nextjs ab testing',
  'self hosted ab testing',
  'keywords:ab-testing',
  'keywords:payload-plugin',
  'maintainer:ramsomwhere',
]
const peers = new Set([
  '@focus-reactive/payload-plugin-ab',
  '@delmaredigital/payload-experiments',
  '@kiryl.pekarski/payload-plugin-ab',
  'ab-testing',
  '@growthbook/growthbook',
  '@growthbook/growthbook-react',
  '@vercel/flags',
  'flags',
  '@marvelapp/react-ab-test',
])
export function summarize(names) {
  const index = names.indexOf(name)
  return {
    examined: names.length,
    position: index < 0 ? null : index + 1,
    peers: names.flatMap((n, i) => (peers.has(n) ? [n + ' #' + (i + 1)] : [])),
    first: names.slice(0, 3),
  }
}

export async function search(query, get = fetch, sleep = wait) {
  const url = new URL('https://registry.npmjs.org/-/v1/search')
  url.search = new URLSearchParams({ text: query, size: '100', from: '0' })
  for (let attempt = 0; ; attempt++) {
    let response
    try {
      response = await get(url, { signal: AbortSignal.timeout(15000) })
      if (response.ok) {
        const { objects, total } = await response.json()
        if (!Array.isArray(objects)) throw Error('Invalid search response')
        return { total, ...summarize(objects.map((item) => item.package.name)) }
      }
      await response.body?.cancel()
      throw Error('HTTP ' + response.status)
    } catch (error) {
      const rateLimit = response?.status === 429
      const retry = response?.headers.get('retry-after')
      const delay =
        retry == null
          ? 0
          : /^\d+$/.test(retry)
            ? Number(retry) * 1000
            : Date.parse(retry) - Date.now()
      if (
        attempt >= 2 ||
        delay > 60000 ||
        (response && !rateLimit && response.status < 500)
      ) {
        if (rateLimit || delay > 60000) error.stop = true
        throw error
      }
      await sleep(
        Math.max(delay || 0, (rateLimit ? 5000 : 1500) * 2 ** attempt),
      )
    }
  }
}

async function main() {
  const rows = []
  for (const query of queries) {
    const observedAt = new Date().toISOString()
    try {
      rows.push({ observedAt, query, ...(await search(query)) })
    } catch (error) {
      rows.push({ observedAt, query, error: error.message })
      process.exitCode = 1
      if (error.stop) break
    }
    if (query !== queries.at(-1)) await wait(1200)
  }
  if (process.argv.includes('--json'))
    console.log(JSON.stringify(rows, null, 2))
  else
    for (const r of rows)
      console.log(
        r.observedAt,
        r.query,
        r.error ||
          [
            r.position ? '#' + r.position : 'absent',
            'in',
            r.examined,
            'examined.',
            r.peers.join(', '),
          ].join(' '),
      )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main()
