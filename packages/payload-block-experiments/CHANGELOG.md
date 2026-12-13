# Changelog

## 0.3.1

- Link to the project website, installation guides, demo and sample size calculator from npm. Update package metadata and document server-side A/B testing workflows.
- Report the package version in the PostHog SDK header. No migration or configuration change is required for upgrades from 0.3.0.

## 0.3.0

- Schedule block and page traffic with an optional worker. A scheduled end pauses traffic for editorial review.
- Record server-confirmed conversions for full-page runs and forward consented events to GA4 or PostHog through the analytics worker.
- Enable assignment-based reporting, sequential intervals, allocation checks, daily charts, segments and a sample-size planner in Payload Admin.
- New installations can select `--scheduling` and `--advanced-statistics`. Both are off by default.
- Regenerate Payload types and the import map. Migrate page observations for the source event ID and create the private collections for the modules you enable. Existing runs keep their click goal.

## 0.2.0

- Added an interactive installer and a read-only setup check. The official Website starter includes a ready-to-use integration for CMS links, block rendering and authenticated preview.
- Added schema discovery and support for layouts inside tabs, groups, rows and collapsibles. Existing explicit registries remain supported.
- Added a MongoDB adapter for transactional replica sets alongside PostgreSQL, and support for Next.js 16 proxy files.
- Added a searchable Payload dashboard for block experiments and optional page runs. Reports distinguish exposed visitors from allocated traffic and indicate unavailable metrics.
- Existing integrations should regenerate their admin import map and types. Review the integration guide before enabling new modules.

## 0.1.1

- Added a step-by-step A/B test for a booking link and guidance on choosing between block and full-page experiments.
- Updated the npm description, keywords and documentation links for Payload CMS and Next.js developers.
- No changes to the plugin API, runtime or database schema.

## 0.1.0

Initial release of the block experiments plugin under the MIT license.

- Reusable block experiments, scoped access, native variant editing and shared winner selection.
- Server-rendered assignment, audience targeting, preview, release history and per-placement detachment.
- PostgreSQL results, consent-aware cross-page goals and optional queued analytics delivery.
- Responsive admin results and side-by-side previews.
- Compiled ES modules, public subpath exports and TypeScript declarations.
