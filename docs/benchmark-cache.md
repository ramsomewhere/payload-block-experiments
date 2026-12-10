# Public page cache benchmark

Run the benchmark against a production build and a disposable PostgreSQL database with `pg_stat_statements` in `shared_preload_libraries`. The script creates fictional public and active pages for both the north and south tenants. It warms each URL with HTML and RSC requests before measuring. Each scenario sends 100 requests at concurrency 1 and again at concurrency 20 by default.

```sh
export DATABASE_URL='postgresql://postgres:password@localhost:5432/ab_benchmark'
export BENCH_DATABASE_URL="$DATABASE_URL"
export NEXT_PUBLIC_SERVER_URL='http://localhost:3100'
export NEXT_TELEMETRY_DISABLED=1
export PAYLOAD_SECRET="$(openssl rand -hex 32)"
export DEMO_PASSWORD="$(openssl rand -hex 16)"
psql "$DATABASE_URL" -c 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements'
yarn install --frozen-lockfile
yarn migrate
yarn seed
yarn build
yarn start -p 3100
```

In another shell with the same exported environment, run the benchmark against the started app.

```sh
node scripts/benchmark-cache.mjs > optimized.json
```

For the baseline, build commit `0c5d665be8567509fded73b298904b67efad1fc4` against a separate seeded benchmark database. Set `telemetry: false` in the baseline Payload configuration as in the optimized demo. Run the updated checkout's benchmark script against the baseline server with `BENCH_DATABASE_URL` set to that server's database. Stop the other Next.js server before each run and leave the analytics worker off. Change `BENCH_REQUESTS` and `BENCH_CONCURRENCY` for longer or more concurrent runs.

TTFB is elapsed time through response headers. Latency includes reading the full body. The SQL count is the change in PostgreSQL's top-level SELECT, INSERT, UPDATE and DELETE statement calls for the dedicated database. The count excludes transactions and the script's statistics queries. The load alternates tenants. Mixed traffic contains equal parts public and active HTML.

## Measured results

One local run used Node 22.23.5, Next.js 15.4.11 and PostgreSQL 17.10. Each scenario contains 100 requests. Values show baseline → optimized.

| Scenario | Concurrency | Median TTFB (ms) | p95 TTFB (ms) | p95 latency (ms) | SQL calls | Requests/s |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ordinary HTML | 1 | 14.77 → 2.71 | 19.03 → 5.19 | 21.38 → 7.37 | 500 → 0 | 55.2 → 248.2 |
| Ordinary RSC | 1 | 6.79 → 2.26 | 9.14 → 4.40 | 15.94 → 5.48 | 500 → 0 | 84.5 → 296.9 |
| Active HTML | 1 | 16.04 → 12.69 | 20.70 → 17.56 | 22.97 → 20.93 | 700 → 300 | 50.9 → 61.9 |
| Active RSC | 1 | 7.34 → 4.41 | 11.63 → 7.21 | 20.35 → 17.86 | 700 → 300 | 57.6 → 75.9 |
| Mixed HTML | 1 | 15.26 → 9.72 | 22.28 → 13.83 | 24.84 → 17.25 | 600 → 150 | 52.9 → 104.8 |
| Ordinary HTML | 20 | 137.89 → 21.22 | 263.66 → 85.99 | 363.29 → 92.48 | 500 → 0 | 77.7 → 504.0 |
| Ordinary RSC | 20 | 77.39 → 23.66 | 126.88 → 35.11 | 210.28 → 47.50 | 500 → 0 | 106.4 → 469.4 |
| Active HTML | 20 | 210.38 → 167.38 | 248.94 → 205.29 | 358.76 → 278.36 | 700 → 300 | 71.9 → 89.3 |
| Active RSC | 20 | 85.39 → 44.55 | 120.65 → 82.82 | 218.80 → 168.32 | 700 → 300 | 96.9 → 134.4 |
| Mixed HTML | 20 | 147.17 → 45.25 | 241.73 → 131.62 | 375.35 → 241.87 | 600 → 150 | 69.7 → 164.7 |

The optimized ordinary HTML and RSC responses carried `s-maxage=60`, and the active responses carried `private, no-store`. The zero-query result describes warm requests within the ISR interval. Cold renders, content edits and cache revalidation can still read PostgreSQL. The workload used one Next.js instance with no CDN and a loopback connection to PostgreSQL.
