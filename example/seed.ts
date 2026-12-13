import { getPayload } from 'payload'
import config from '../payload.config'
const payload = await getPayload({ config })
const password = process.env.DEMO_PASSWORD
if (!password || password.length < 12)
  throw Error('Set DEMO_PASSWORD to a value of at least 12 characters')
const accounts = [
  ['admin', 'admin', 'north'],
  ['ana', 'editor', 'north'],
  ['bea', 'editor', 'south'],
  ['cai', 'tenant-admin', 'south'],
  ['leo', 'tenant-admin', 'north'],
] as const
for (const [name, role, tenant] of accounts) {
  const email = name + '@example.test'
  const existing = (
    await payload.find({
      collection: 'users',
      where: { email: { equals: email } },
      limit: 1,
    })
  ).docs[0]
  if (existing) {
    await payload.update({
      collection: 'users',
      id: existing.id,
      data: { role, tenant },
    })
  } else {
    await payload.create({
      collection: 'users',
      data: { email, password, role, tenant },
    })
  }
}
const admin = (
  await payload.find({
    collection: 'users',
    where: { role: { equals: 'admin' } },
    limit: 1,
  })
).docs[0]
const article =
  (await payload.find({ collection: 'articles', limit: 1 })).docs[0] ||
  (await payload.create({
    collection: 'articles',
    data: { title: 'Related article' },
  }))
for (const [slug, title] of [
  ['demo', 'Main page'],
  ['demo/sub', 'Child page'],
]) {
  if (
    !(
      await payload.count({
        collection: 'pages',
        where: { slug: { equals: slug } },
      })
    ).totalDocs
  )
    await payload.create({
      collection: 'pages',
      user: admin,
      overrideAccess: false,
      data: {
        title,
        slug,
        tenant: 'north',
        _status: 'published',
        layout: [
          { blockType: 'copy', body: slug === 'demo' ? 'Plan a weekend hike' : 'Explore the route' },
          { blockType: 'feature', article: article.id },
          { blockType: 'booking', label: 'Open bookings' },
        ],
      },
    })
}
await payload.destroy()
