import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packPlugin } from './pack-plugin.mjs'

const root = new URL('../', import.meta.url)
const example = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const pkg = JSON.parse(readFileSync(new URL('packages/payload-block-experiments/package.json', root), 'utf8'))
const dir = mkdtempSync(join(tmpdir(), 'block-experiments-consumer-'))
const run = (command, args) => execFileSync(command, args, { cwd: dir, stdio: 'inherit' })

try {
  const archive = packPlugin(dir)
  // Yarn Classic can cache a local tarball by path even when its bytes change.
  const tarball = join(dir, archive.shasum + '.tgz')
  renameSync(archive.path, tarball)
  assert.ok(archive.files.includes('bin/cli.mjs'))
  assert.ok(archive.files.includes('LICENSE'), 'The archive must include the MIT license')
  for (const file of archive.files) {
    assert.doesNotMatch(file, /(?:\.map$|(?:^|\/)\.env(?:\.|$)|\.(?:pem|key|p12)$)/i, 'Private or debug file in archive')
    assert.match(file, /^(bin\/(cli|config|scaffold)\.mjs$|dist\/|package\.json$|README\.md$|CHANGELOG\.md$|LICENSE$)/, 'Unexpected file in archive')
  }
  assert.ok(archive.files.includes('dist/admin.css'))
  for (const entry of Object.values(pkg.exports)) {
    assert.ok(archive.files.includes(entry.import.slice(2)))
    assert.ok(archive.files.includes(entry.types.slice(2)))
  }
  const deps = {}
  for (const name of [...Object.keys(pkg.peerDependencies), 'graphql', 'react-dom']) {
    if (example.dependencies[name]) deps[name] = example.dependencies[name]
    else assert.ok(pkg.peerDependenciesMeta?.[name]?.optional)
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'package-smoke-consumer', private: true, type: 'module',
    dependencies: { ...deps, [pkg.name]: 'file:' + tarball },
    devDependencies: pkg.devDependencies,
  }))
  copyFileSync(new URL('yarn.lock', root), join(dir, 'yarn.lock'))
  run('yarn', ['install', '--non-interactive', '--prefer-offline'])
  const installed = join(dir, 'node_modules', pkg.name)
  const installedManifest = JSON.parse(readFileSync(join(installed, 'package.json'), 'utf8'))
  assert.equal(installedManifest.license, 'MIT')
  assert.notEqual(installedManifest.private, true)
  assert.equal(installedManifest.publishConfig?.access, 'public')
  assert.deepEqual(readFileSync(join(installed, 'LICENSE')), readFileSync(new URL('LICENSE', root)))
  for (const file of ['dist/admin.js', 'dist/tracker.js', 'dist/compare.js']) {
    assert.match(readFileSync(join(installed, file), 'utf8'), /^['"]use client['"];/)
  }
  const exports = Object.keys(pkg.exports).map(key => pkg.name + key.slice(1))
  writeFileSync(join(dir, 'consumer.ts'), exports.map((path, i) =>
    `import * as entry${i} from '${path}'; export { entry${i} };`
  ).join('\n'))
  run('yarn', ['tsc', '--noEmit', '--strict', '--skipLibCheck', '--module', 'NodeNext', '--target', 'ES2022', 'consumer.ts'])
  // The admin entry imports CSS and runs through Next's client bundler in the demo browser suite.
  const server = exports.filter(path => !path.endsWith('/admin'))
  run(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    for (const path of ${JSON.stringify(server)}) assert.ok(Object.keys(await import(path)).length)
    for (const [suffix, names] of Object.entries({
      '': ['runExperimentSchedules'],
      '/analytics': ['ga4Analytics', 'postHogAnalytics', 'combineAnalytics'],
      '/goals': ['recordPageBusinessGoal'],
      '/next': ['collectAssignments'],
    })) {
      const entry = await import('payload-block-experiments' + suffix)
      for (const name of names) assert.equal(typeof entry[name], 'function', name)
    }
  `])
  if (process.env.KEEP_TESTED_TARBALL === '1') {
    const destination = new URL('artifacts/', root)
    mkdirSync(destination, { recursive: true })
    copyFileSync(tarball, new URL(pkg.name + '-' + pkg.version + '.tgz', destination))
  }
  console.log('Verified packed files, client boundaries, consumer types and server imports.')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
