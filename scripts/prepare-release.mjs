import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import semver from 'semver'

const name = 'payload-block-experiments'
const tag = process.env.RELEASE_TAG
const version = semver.valid(tag)
if (!version || (tag !== version && tag !== 'v' + version)) {
  throw new Error('Expected a release tag such as v0.1.1 or v0.2.0-beta.1')
}

const published = JSON.parse(
  execFileSync(
    'npm',
    [
      'view',
      name,
      'dist-tags.latest',
      'versions',
      '--json',
      '--registry=https://registry.npmjs.org/',
    ],
    { encoding: 'utf8' },
  ),
)
if (published.versions.includes(version)) {
  throw new Error(name + '@' + version + ' is already published')
}
if (!semver.gt(version, published['dist-tags.latest'])) {
  throw new Error(
    'The release must be newer than npm latest (' +
      published['dist-tags.latest'] +
      ')',
  )
}

// Keep the Yarn Classic workspace linked to the local plugin during the release tests.
const pluginPath = 'packages/' + name + '/package.json'
const plugin = JSON.parse(readFileSync(pluginPath, 'utf8'))
const example = JSON.parse(readFileSync('package.json', 'utf8'))
if (
  plugin.name !== name ||
  plugin.private ||
  !example.private ||
  !example.dependencies[name]
) {
  throw new Error('Unexpected plugin or example workspace configuration')
}
plugin.version = version
example.dependencies[name] = version
writeFileSync(pluginPath, JSON.stringify(plugin, null, 2) + '\n')
writeFileSync('package.json', JSON.stringify(example, null, 2) + '\n')
console.log('Preparing ' + name + '@' + version)
const destinationsPath = 'packages/' + name + '/src/destinations.ts'
const destinations = readFileSync(destinationsPath, 'utf8')
const header = /'PostHog-Sdk-Info': 'payload-block-experiments\/[^']+'/
if (!header.test(destinations)) throw new Error('Missing PostHog SDK identifier')
writeFileSync(
  destinationsPath,
  destinations.replace(header, "'PostHog-Sdk-Info': '" + name + '/' + version + "'"),
)
