#!/usr/bin/env node
import {
  existsSync,
  readFileSync,
  writeFileSync,
  realpathSync,
  unlinkSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve, dirname, relative, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { createInterface } from 'node:readline/promises'
import { register } from './config.mjs'
import { generated, optionsFile, proxyFile, websiteFile } from './scaffold.mjs'

const usage = `Payload Block Experiments
  npx payload-block-experiments init [--dry-run | --yes] [--pages pages] [--layout content.layout]
  npx payload-block-experiments doctor
  Options: --config src/payload.config.ts   --adapter mongodb|postgres   --manual   --skip-generate
  Optional modules on first setup: --scheduling   --advanced-statistics
Run from the Payload project root. --manual skips Website page edits.
No migrations or dependency installations are performed.`
const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '')
const root = realpathSync(process.cwd())
function safe(path) {
  const absolute = resolve(root, path)
  const real = existsSync(absolute)
    ? realpathSync(absolute)
    : resolve(
        realpathSync(dirname(absolute)),
        relative(dirname(absolute), absolute),
      )
  if (!real.startsWith(root + sep) || real !== absolute)
    throw Error(
      'Expected a project file, not an external path or symlink: ' + path,
    )
  return relative(root, absolute)
}
function main() {
  const {
    values: v,
    positionals: [cmd, ...rest],
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      'dry-run': { type: 'boolean' },
      yes: { type: 'boolean', short: 'y' },
      manual: { type: 'boolean' },
      scheduling: { type: 'boolean' },
      'advanced-statistics': { type: 'boolean' },
      'skip-generate': { type: 'boolean' },
      config: { type: 'string' },
      layout: { type: 'string' },
      pages: { type: 'string' },
      adapter: { type: 'string' },
    },
  })
  if (v.help || !cmd) return console.log(usage)
  if (!['init', 'doctor'].includes(cmd) || rest.length) throw Error(usage)
  for (const key of ['pages', 'layout'])
    if (
      v[key] !== undefined &&
      (!/^[\w-]+(?:\.[\w-]+)*$/.test(v[key]) ||
        v[key]
          .split('.')
          .some((k) => ['__proto__', 'prototype', 'constructor'].includes(k)))
    )
      throw Error('Invalid --' + key)
  const pkg = JSON.parse(read('package.json') || '{}')
  const deps = { ...pkg.devDependencies, ...pkg.dependencies }
  const configs = v.config
    ? [v.config]
    : ['src/payload.config.ts', 'payload.config.ts'].filter(existsSync)
  if (configs.length !== 1 || !existsSync(configs[0]))
    throw Error(
      'Run inside a Payload project or pass --config path/to/payload.config.ts.',
    )
  const config = safe(configs[0])
  const src = dirname(config)
  const file = (name) => safe(resolve(src, name))
  const source = read(config)
  const adapters = ['mongodb', 'postgres'].filter(
    (a) => deps['@payloadcms/db-' + a],
  )
  const adapter = v.adapter ?? (adapters.length === 1 ? adapters[0] : null)
  if (!adapters.includes(adapter))
    throw Error(
      'Select an installed --adapter mongodb or postgres. Other adapters are unsupported.',
    )
  const mongo = adapter === 'mongodb'
  const version = (name) => {
    const local = read('node_modules/' + name + '/package.json')
    return local ? JSON.parse(local).version : deps[name]?.replace(/^[~^]/, '')
  }
  const next = version('next')
  const payload = version('payload')
  const fn = next?.startsWith('16.') ? 'proxy' : 'middleware'
  const entries = ['src/', '']
    .flatMap((dir) =>
      ['middleware', 'proxy'].flatMap((base) =>
        ['ts', 'js'].map((ext) => dir + base + '.' + ext),
      ),
    )
    .filter(existsSync)
  const server = entries[0] ?? file(fn + '.ts')
  const settings = file('experiments.ts')
  const renderer = file('ExperimentBlocks.tsx')
  const route = src + '/app/(frontend)/[slug]/page.tsx'
  const home = src + '/app/(frontend)/page.tsx'
  const blocks = src + '/blocks/RenderBlocks.tsx'
  const link = src + '/components/Link/index.tsx'
  const website =
    [route, blocks, link].every(existsSync) &&
    !v.manual &&
    (!v.pages || v.pages === 'pages') &&
    (!v.layout || v.layout === 'layout')
  function supports(version, major, minor, patch) {
    if (!/^\d+\.\d+\.\d+$/.test(version)) return false
    const [a, b, c] = version.split('.').map(Number)
    return a === major && (b > minor || (b === minor && c >= patch))
  }
  const okVersion =
    supports(payload, 3, 94, 2) &&
    (supports(next, 15, 4, 11) || supports(next, 16, 4, 6))
  console.log(
    'Payload ' +
      (payload || 'missing') +
      ' · Next.js ' +
      (next || 'missing') +
      ' · ' +
      adapter +
      (website ? ' · Website template' : ' · custom app'),
  )
  if (mongo)
    console.log(
      'MongoDB needs transactions. Use a replica set and configure replicaSet in DATABASE_URL or the adapter options.',
    )
  if (cmd === 'doctor') {
    let failures = 0
    const check = (ok, txt) => {
      console.log((ok ? 'OK    ' : 'FIX   ') + txt)
      if (!ok) failures++
    }
    check(okVersion, 'Check supported Payload 3 and Next.js 15 or 16 versions.')
    check(
      Boolean(deps['payload-block-experiments']),
      'Install payload-block-experiments in this app.',
    )
    check(
      /blockExperiments\s*\(/.test(source) ||
        (/\bblockTests\b/.test(source) &&
          read(settings).includes('blockExperiments(')),
      'Register blockExperiments in ' + config,
    )
    check(
      entries.length === 1 && read(server).includes('withBlockVisitor'),
      'Compose withBlockVisitor in ' + server,
    )
    const renderFiles = [
      renderer,
      route,
      blocks,
      src + '/app/page.tsx',
      'example/site-page.tsx',
    ]
      .map(read)
      .join('\n')
    check(
      /renderPayloadBlocks\(|renderLayout\(/.test(renderFiles),
      'Check server renderer integration and custom routes.',
    )
    const map = ['js', 'ts']
      .map((ext) => read(src + '/app/(payload)/admin/importMap.' + ext))
      .join('')
    check(
      /payload-block-experiments\/admin/.test(map) &&
        map.includes('ExperimentsDashboard'),
      'Regenerate Payload admin import map.',
    )
    check(
      read(src + '/payload-types.ts').includes('block-experiments'),
      'Regenerate Payload types.',
    )
    if (website) {
      check(
        read(route).includes('<ExperimentBlocks ') &&
          [route, home]
            .filter(existsSync)
            .every((path) =>
              /export\s+const\s+dynamic\s*=\s*['"]force-dynamic['"]/.test(
                read(path),
              ),
            ),
        'Check Website rendering and dynamic page routes.',
      )
      check(
        read(link).includes('data-ab-goal'),
        'Connect the link goal to CMSLink.',
      )
    }
    console.log(
      'Static checks only. Verify your migration, permissions, consent cookie and a real exposure in staging.',
    )
    if (failures) process.exitCode = 1
    return
  }
  if (!okVersion)
    throw Error(
      'Check Payload and Next.js versions before installing. See the plugin peer requirements.',
    )
  if (entries.length > 1)
    throw Error(
      'Multiple proxy/middleware entry points found. Keep one entry point before setup.',
    )
  const plan = new Map()
  const change = (path, content) => {
    const target = safe(path)
    if (read(target) !== content) plan.set(target, content)
  }
  const create = (path, content) => {
    if (existsSync(path)) {
      if (!generated(read(path)))
        throw Error(
          'Refusing to overwrite ' +
            path +
            '. Rename it or configure manually.',
        )
      if (path === settings && !read(path).includes('/adapters/' + adapter))
        throw Error('Review the adapter already configured in ' + path)
      console.log('Keeping ' + path)
    } else change(path, content)
  }
  change(config, register(source, config))
  if (existsSync(settings) && (v.scheduling || v['advanced-statistics']))
    console.log(
      'Existing settings are preserved. Enable scheduling or advancedStatistics manually in ' +
        settings +
        '.',
    )
  if (v.scheduling)
    console.log(
      'Apply the migration and run runExperimentSchedules from a trusted job every minute.',
    )
  if (v['advanced-statistics'])
    console.log(
      'Apply the migration. Check consent and assignment tracking before launch.',
    )
  create(settings, optionsFile({ ...v, mongo }))
  if (!entries.length) create(server, proxyFile(fn, website))
  else if (!read(server).includes('withBlockVisitor'))
    console.log(
      'Keeping ' +
        server +
        '. Wrap your existing NextResponse with withBlockVisitor(request, response) before serving experiments.',
    )
  if (website) {
    let page = read(route),
      registry = read(blocks),
      links = read(link)
    if (!page.includes('<ExperimentBlocks ')) {
      const original = /<RenderBlocks\s+blocks=\{layout\}\s*\/>/g
      if (
        page.match(original)?.length !== 1 ||
        !page.includes('const { hero, layout } = page') ||
        !page.includes('isEnabled: draft') ||
        !page.includes(
          "import { RenderBlocks } from '@/blocks/RenderBlocks'",
        ) ||
        !registry.includes('blockComponents[blockType]') ||
        !links.includes('<Link ')
      )
        throw Error(
          'Custom Website renderer detected. Run init --manual and integrate renderPayloadBlocks in your own component.',
        )
      page = page
        .replace(
          "import { RenderBlocks } from '@/blocks/RenderBlocks'",
          "import { ExperimentBlocks } from '@/ExperimentBlocks'",
        )
        .replace(
          original,
          "<ExperimentBlocks blocks={layout} pageID={'id' in page ? page.id : undefined} draft={draft} />",
        )
      registry = registry.replace(
        'blockComponents[blockType]',
        'blockComponents[blockType as keyof typeof blockComponents]',
      )
      if (!links.includes('data-ab-goal'))
        links = links.replaceAll('<Link ', '<Link data-ab-goal="link-click" ')
      change(blocks, registry)
      change(link, links)
    }
    // A slug missing from generateStaticParams can otherwise become a static
    // response on first visit. Both entry points read per-request headers.
    for (const [path, code] of [
      [route, page],
      [home, read(home)],
    ]) {
      if (!code) continue
      if (path === home && !code.includes("from './[slug]/page'"))
        throw Error(
          'Custom home route detected. Use init --manual to preserve its rendering strategy.',
        )
      if (/export\s+const\s+dynamic\s*=\s*['"]force-dynamic['"]/.test(code))
        continue
      if (/export\s+const\s+dynamic\s*=/.test(code))
        throw Error(
          'Custom route cache setting in ' + path + '. Use init --manual.',
        )
      change(
        path,
        code.trimEnd() + "\n\nexport const dynamic = 'force-dynamic'\n",
      )
    }
    if (page !== read(route) && !plan.has(route)) change(route, page)
    create(renderer, websiteFile)
  } else
    console.log(
      'Custom renderer: call renderPayloadBlocks from payload-block-experiments/next. Mark a link with data-ab-goal="link-click".',
    )
  if (!plan.size)
    return console.log('No changes needed. Run doctor to check your setup.')
  console.log('Proposed changes:')
  for (const path of plan.keys())
    console.log((existsSync(path) ? '  Update ' : '  Create ') + path)
  const generate =
    !v['skip-generate'] && existsSync('node_modules/payload/bin.js')
  if (generate)
    console.log(
      '  Run the local Payload CLI to generate the admin import map and TypeScript types.',
    )
  if (v['dry-run']) return
  return apply(plan, v.yes, generate, config)
}
async function apply(plan, yes, generate, config) {
  if (!yes) {
    if (!process.stdin.isTTY)
      throw Error(
        'Review the plan and run again with --yes to write these files.',
      )
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      if (
        !/^y(es)?$/i.test(
          (await rl.question('Apply these changes? [y/N] ')).trim(),
        )
      )
        return
    } finally {
      rl.close()
    }
  }
  const originals = new Map()
  try {
    for (const [file, contents] of plan) {
      const old = existsSync(file) ? read(file) : null
      originals.set(file, old)
      writeFileSync(file, contents, { flag: old === null ? 'wx' : 'w' })
    }
  } catch (error) {
    for (const [file, old] of originals)
      if (old !== null) writeFileSync(file, old)
      else if (existsSync(file) && read(file) === plan.get(file))
        unlinkSync(file)
    throw error
  }
  const commands = ['generate:importmap', 'generate:types']
  const manualSteps = commands
    .map((command) => 'npx payload ' + command)
    .join('\n')
  if (generate) {
    for (const command of commands) {
      const result = spawnSync(
        process.execPath,
        [resolve('node_modules/payload/bin.js'), command],
        {
          stdio: 'inherit',
          env: { ...process.env, PAYLOAD_CONFIG_PATH: resolve(config) },
        },
      )
      if (result.status !== 0)
        throw Error(
          'Configuration written. Fix the Payload error above, then run:\n' +
            manualSteps,
        )
    }
  } else console.log(manualSteps)
  console.log(
    'Run npx payload-block-experiments doctor to check your setup.\nReview permissions and migrations before deployment. Connect your consent manager to ab-consent=yes and dispatch ab-consent-change after opt-in.',
  )
}
try {
  await main()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
