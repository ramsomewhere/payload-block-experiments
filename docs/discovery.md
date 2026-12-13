# Check npm search visibility

Run `node scripts/check-npm-discovery.mjs` with Node.js 22 or later. Use `--json` for a dated snapshot. The checker sends sequential GET requests to the public registry search endpoint. It does not install the package or use npm credentials.

Each query examines up to 100 results. Positions start at one. A null position means the exact package name was absent from that sample. An error means the query failed. The peer list highlights selected packages in the sample and does not imply feature parity.

Compare the package name and maintainer queries with `npm search payload-block-experiments --json --searchlimit=100` and `npm view payload-block-experiments version`. Search results can change between requests. Only the registry metadata endpoint confirms which version the latest tag points to.
