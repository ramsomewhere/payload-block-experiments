// Build a standalone consumer from tracked demo files only.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
if (!process.argv[2]) throw Error('Pass a new destination directory')
const target = resolve(process.argv[2])
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const files = execFileSync(
  'git',
  [
    'ls-files',
    '-z',
    '--',
    'app',
    'example',
    'migrations',
    'tests/helpers.ts',
    'tests/example.spec.ts',
    '.env.example',
    '.gitignore',
    '.nvmrc',
    'compose.yaml',
    'middleware.ts',
    'next.config.mjs',
    'next-env.d.ts',
    'payload-types.ts',
    'payload.config.ts',
    'playwright.config.ts',
    'tsconfig.json',
    'LICENSE',
    'yarn.lock',
  ],
  { cwd: root, encoding: 'utf8' },
)
  .split('\0')
  .filter(Boolean)
if (!files.includes('example/README.md'))
  throw Error('Missing example documentation')
mkdirSync(target)
for (const file of files) {
  const out = join(target, file === 'example/README.md' ? 'README.md' : file)
  mkdirSync(dirname(out), { recursive: true })
  copyFileSync(join(root, file), out)
}
delete pkg.workspaces
pkg.name = 'payload-ab-testing-example'
pkg.scripts = Object.fromEntries(
  [
    'dev',
    'build',
    'start',
    'generate:types',
    'generate:importmap',
    'migrate',
    'seed',
    'typecheck',
    'schedules:run',
    'analytics:flush',
  ].map((key) => [key, pkg.scripts[key]]),
)
pkg.scripts.test = 'playwright test example.spec.ts'
delete pkg.devDependencies.semver
writeFileSync(join(target, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
console.log('Standalone app ready. Run yarn install in the new directory.')
