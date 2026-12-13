# A/B testing with Payload CMS and the Next.js App Router

Run a two-variant CTA experiment on two local pages. The example stores assignments and consented measurements in PostgreSQL. You do not need an external analytics account. This is a development project with fictional accounts and shared demo passwords. Keep it off public networks.

## Choose a project

Use Node.js 22.23.5, Yarn Classic 1.22.22 and Docker Compose v2. Start at the root of the [plugin repository](https://github.com/ramsomewhere/payload-block-experiments).

For a standalone app using the published npm dependency, run these commands once. Choose a new directory. The export uses the same app, database migrations and browser test as the workspace.

```sh
node scripts/export-example.mjs ../payload-ab-testing-example
cd ../payload-ab-testing-example
yarn install
```

If you already have the standalone template, start with `yarn install`. To try local plugin changes instead, stay at the repository root and run `yarn install --frozen-lockfile`. The workspace resolves the local plugin and builds it during installation.

## Run locally

Use an empty, disposable database. The setup script creates a private .env file and refuses to overwrite one. The database listens on loopback port 55432. Use the same project directory for all Compose commands.

```sh
node example/setup.mjs
docker compose up -d --wait
set -a
. ./.env
set +a
yarn migrate
yarn seed
yarn build
yarn start -H 127.0.0.1 -p 3100
```

For hot reload, use `yarn dev -H 127.0.0.1 -p 3100` instead of building and starting. Use the production build for cache and browser tests. Keep the localhost origin consistent in both windows. If your machine resolves localhost only to IPv6, set NEXT_PUBLIC_SERVER_URL to http://127.0.0.1:3100 before building and use that origin for all visits.

## Try a change on two pages

1. Sign in at [Payload Admin](http://localhost:3100/admin) with `admin@example.test` and the local DEMO_PASSWORD from .env. The seed creates **Main page** and **Child page** in Pages. Each has a Hero headline, related article and CTA. Existing page content survives a second seed.
2. Open **Main page**. Expand the CTA and choose **Create experiment from this block**. Confirm and open the experiment. Leave A as “Open bookings”, change B to “Check availability”, assign 50% to each and select **Booking link click**.
3. Save, compare both variants, activate the test and publish the page draft. On **Child page**, replace the standalone CTA with an **A/B Experiment** block pointing to that same experiment. Publish the child page.
4. Visit [the main page](http://localhost:3100/demo) in a separate private window. Select **Allow analytics** and bring the link into view. Follow **Child page** to [the second placement](http://localhost:3100/demo/sub). Expect the same label. Click it to reach Bookings.
5. Refresh **Experiment results**. A single visitor can generate two visible exposures across the placements. Look for the click on the selected variant. Preview traffic and observations without consent do not count. A 50/50 split does not guarantee alternation.
6. For a release rehearsal, select **Finish and choose winner** and choose B. Revisit both pages to confirm they now show “Check availability”. This demonstrates rollout, not statistical evidence. Use the [sample planner](https://ramsomewhere.github.io/payload-block-experiments-site/calculator/) before a real experiment.

To measure a submitted form, use a fresh experiment with **Demo request submitted**. After a consented exposure, follow **Request a demo** and submit a topic. The server hook in `example/demo-requests.ts` records a business goal on creation using the stored document ID and time. It assumes the demo's north tenant.

## How the pieces connect

- `payload.config.ts` registers the plugins. `example/model.ts` defines Pages, editorial access, goals and the PostgreSQL lock. Hero and CTA retain the original storage slugs `copy` and `booking` for migration compatibility.
- `middleware.ts` establishes the visitor ID and private routing. `example/site-page.tsx` renders selected blocks. The consent control and CTA live in `example/components.tsx`.
- `example/seed.ts` supplies fictional data. The browser test creates its own pages, wraps a CTA, activates both variants, checks persistence and metrics, and releases B.

## Verify and clean up

In another terminal in the same directory, run these commands while the server is running.

```sh
set -a
. ./.env
set +a
yarn typecheck
yarn playwright install chromium
yarn playwright test example.spec.ts
```

Stop the app with Ctrl+C. Use `docker compose down` to retain data. Only for this disposable project, `docker compose down -v` removes the database volume and all results. Keep .env private. To start over with new credentials, remove the disposable volume before regenerating the file.
