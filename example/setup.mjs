import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const value = () => randomBytes(32).toString('hex')
const password = value()
const local = {
  POSTGRES_PASSWORD: password,
  DATABASE_URL:
    'postgresql://demo:' + password + '@127.0.0.1:55432/experiments',
  PAYLOAD_SECRET: value(),
  DEMO_PASSWORD: value(),
}
const template = readFileSync(
  new URL('../.env.example', import.meta.url),
  'utf8',
)
const env = template.replace(/^([A-Z_]+)=$/gm, (line, key) =>
  Object.hasOwn(local, key) ? key + '=' + local[key] : line,
)
writeFileSync(new URL('../.env', import.meta.url), env, {
  flag: 'wx',
  mode: 0o600,
})
console.log('Created .env for local use. Keep this file private.')
