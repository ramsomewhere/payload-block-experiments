import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const cli = fileURLToPath(
  new URL('../packages/payload-block-experiments/bin/cli.mjs', import.meta.url),
)
const config =
  "import { buildConfig } from 'payload'\nconst plugins = []\nexport default buildConfig({ plugins, collections: [] })\n"
function fixture(t, next = '16.4.6') {
  mkdirSync('artifacts', { recursive: true })
  const dir = mkdtempSync(resolve('artifacts/cli-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const write = (p, s) => {
    mkdirSync(join(dir, p, '..'), { recursive: true })
    writeFileSync(join(dir, p), s)
  }
  write(
    'package.json',
    JSON.stringify({
      dependencies: {
        next,
        payload: '3.96.0',
        '@payloadcms/db-mongodb': '3.96.0',
        'payload-block-experiments': '0.2.0',
      },
    }),
  )
  write('src/payload.config.ts', config)
  const run = (...args) => {
    const r = spawnSync(process.execPath, [cli, ...args], {
      cwd: dir,
      encoding: 'utf8',
    })
    return { code: r.status, text: r.stdout + r.stderr }
  }
  return {
    write,
    run,
    read: (p) => readFileSync(join(dir, p), 'utf8'),
    has: (p) => existsSync(join(dir, p)),
  }
}
test('preview, apply and repeat safely with existing plugins and a Next 16 proxy', (t) => {
  const f = fixture(t)
  const plan = f.run('init', '--dry-run')
  assert.equal(plan.code, 0, plan.text)
  assert.match(plan.text, /proxy.ts/)
  assert.equal(f.read('src/payload.config.ts'), config)
  assert.ok(!f.has('src/experiments.ts'))
  const install = f.run('init', '--yes')
  assert.equal(install.code, 0, install.text)
  const updated = f.read('src/payload.config.ts')
  assert.match(updated, /\.\.\.plugins/)
  assert.match(f.read('src/experiments.ts'), /mongoExperimentLock/)
  assert.match(f.read('src/proxy.ts'), /function proxy/)
  assert.equal(f.run('init', '--yes').code, 0)
  assert.equal(f.read('src/payload.config.ts'), updated)
  assert.match(f.run('doctor').text, /renderer/i)
})
test('does not overwrite host files or silently replace middleware', (t) => {
  const f = fixture(t, '15.4.11')
  f.write('src/middleware.ts', '// custom auth')
  f.write('src/experiments.ts', '// my file')
  const result = f.run('init', '--yes')
  assert.notEqual(result.code, 0)
  assert.match(result.text, /experiments.ts/)
  assert.equal(f.read('src/payload.config.ts'), config)
  assert.equal(f.read('src/experiments.ts'), '// my file')
  assert.equal(f.read('src/middleware.ts'), '// custom auth')
})
test('accepts inline plugins and explicit overrides, leaves custom middleware intact', (t) => {
  const f = fixture(t, '15.4.11')
  f.write(
    'src/payload.config.ts',
    config.replace('plugins,', 'plugins: [custom()],'),
  )
  f.write('src/middleware.ts', '// custom auth')
  const result = f.run(
    'init',
    '--yes',
    '--pages',
    'posts',
    '--layout',
    'content.sections',
  )
  assert.equal(result.code, 0, result.text)
  assert.match(result.text, /withBlockVisitor/)
  assert.match(f.read('src/payload.config.ts'), /custom\(\)/)
  assert.match(f.read('src/experiments.ts'), /content.sections/)
  assert.equal(f.read('src/middleware.ts'), '// custom auth')
  assert.ok(!f.has('src/proxy.ts'))
})
test('unsafe arguments and unrecognized configs do not make partial edits', (t) => {
  const f = fixture(t)
  assert.notEqual(f.run('init', '--yes', '--layout', '../danger').code, 0)
  f.write('src/payload.config.ts', 'export default customFactory()')
  assert.notEqual(f.run('init', '--yes').code, 0)
  assert.ok(!f.has('src/experiments.ts'))
})

test('Website configures dynamic home and slug routes once, including a goal on CMS links', (t) => {
  const f = fixture(t)
  const route = 'src/app/(frontend)/[slug]/page.tsx'
  const home = 'src/app/(frontend)/page.tsx'
  f.write(
    home,
    "import PageTemplate from './[slug]/page'\nexport default PageTemplate\n",
  )
  f.write(
    route,
    "import { RenderBlocks } from '@/blocks/RenderBlocks'\nconst { isEnabled: draft } = await draftMode()\nconst { hero, layout } = page\nreturn <RenderBlocks blocks={layout} />",
  )
  f.write(
    'src/blocks/RenderBlocks.tsx',
    'const Block = blockComponents[blockType]',
  )
  f.write('src/components/Link/index.tsx', '<Link href={href} />')
  for (let i = 0; i < 2; i++) {
    const result = f.run('init', '--yes')
    assert.equal(result.code, 0, result.text)
    for (const path of [route, home])
      assert.equal(f.read(path).match(/force-dynamic/g)?.length, 1)
    assert.match(f.read('src/components/Link/index.tsx'), /data-ab-goal/)
  }
})
test('rejects host versions below the published peer range before changes', (t) => {
  const f = fixture(t, '15.4.10')
  assert.equal(f.run('init', '--yes').code, 1)
  assert.equal(f.read('src/payload.config.ts'), config)
})

test('running init generates the import map and types only after confirmation', (t) => {
  const f = fixture(t)
  f.write(
    'node_modules/payload/package.json',
    JSON.stringify({ version: '3.96.0', bin: { payload: 'bin.js' } }),
  )
  f.write(
    'node_modules/payload/bin.js',
    "require('node:fs').appendFileSync('ran',process.argv[2]+'\\n')",
  )
  assert.equal(f.run('init', '--dry-run').code, 0)
  assert.equal(f.has('ran'), false)
  assert.equal(f.run('init', '--yes').code, 0)
  assert.equal(f.read('ran'), 'generate:importmap\ngenerate:types\n')
  assert.equal(f.run('init', '--yes').code, 0)
  assert.equal(f.read('ran'), 'generate:importmap\ngenerate:types\n')
})

test('optional settings require explicit flags and never overwrite existing settings', (t) => {
  const f = fixture(t)
  const flags = ['--scheduling', '--advanced-statistics']
  const added = f.run('init', '--yes', ...flags)
  assert.equal(added.code, 0, added.text)
  assert.match(f.read('src/experiments.ts'), /advancedStatistics: true/)
  assert.match(f.read('src/experiments.ts'), /scheduling: true/)
  assert.match(added.text, /runExperimentSchedules/)
  const original = fixture(t)
  assert.equal(original.run('init', '--yes').code, 0)
  const text = original.read('src/experiments.ts')
  assert.doesNotMatch(text, /advancedStatistics|scheduling/)
  assert.match(original.run('init', '--yes', ...flags).text, /manually/)
  assert.equal(original.read('src/experiments.ts'), text)
})
