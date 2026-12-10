import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildConfig } from 'payload'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { blockExperiments, pageExperiments, pageExperimentRuns } from 'payload-block-experiments'
import { demoRequests } from './example/demo-requests'
import { articles, pages, users, options } from './example/model'
import { pageChanged } from './example/site-changes'
const root = path.dirname(fileURLToPath(import.meta.url))
export default buildConfig({
  telemetry: false,
  secret: process.env.PAYLOAD_SECRET || '',
  db: postgresAdapter({
    pool: { connectionString: process.env.DATABASE_URL },
    push: false,
    migrationDir: path.join(root, 'migrations'),
  }),
  admin: { user: 'users', importMap: { baseDir: root } },
  typescript: { outputFile: path.join(root, 'payload-types.ts') },
  collections: [users, articles, pages, demoRequests],
  // Retain the old global as inert storage to avoid dropping existing data.
  globals: [{ slug: '_abManifest', admin: { hidden: true }, access: { read: () => false, update: () => false }, fields: [{ name: 'manifest', type: 'json' }] }],
  plugins: [
    pageExperiments(options),
    ...(process.env.ENABLE_PAGE_EXPERIMENT_RUNS === '1' ? [pageExperimentRuns({
      ...options,
      onRunChange: run => {
        const control = run.variants.find(v => v.id === run.control)
        if (control) pageChanged(decodeURIComponent(control.path.slice(1)))
      },
    })] : []),
    blockExperiments(options),
  ],
})
