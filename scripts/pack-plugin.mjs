import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repo = fileURLToPath(new URL('../', import.meta.url))

export function packPlugin(destination) {
  mkdirSync(destination, { recursive: true })
  const output = execFileSync('npm', [
    'pack', './packages/payload-block-experiments', '--json', '--pack-destination', destination,
  ], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  const [archive] = JSON.parse(output)
  return {
    path: join(destination, archive.filename),
    shasum: archive.shasum,
    files: archive.files.map(({ path }) => path),
  }
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(packPlugin(join(repo, 'artifacts')).path)
}
