# Prepare an npm release

The installable package is `packages/payload-block-experiments`. The root workspace is a private example app. The package tarball contains the compiled ES modules, TypeScript declarations, admin CSS, README, changelog and MIT license.

1. Set the same version in the package manifest and the example app’s workspace dependency. Update the changelog and local tarball examples.
2. Run `yarn install --frozen-lockfile`, `yarn build:plugin`, `yarn typecheck`, `yarn test`, `yarn test:package` and `yarn build`. The clean-consumer test checks the installed package, including its license and public exports. Exercise the [browser, migration and analytics suites](integration.md#run-verification).
3. Run `yarn pack:plugin` to create the versioned tarball in `artifacts/`. Run `npm publish ./artifacts/payload-block-experiments-<version>.tgz --dry-run` to review what npm would receive.
4. When the release is approved, sign in to npm as the package maintainer and verify the account with `npm whoami --registry=https://registry.npmjs.org/`. Publish the tested tarball from step 3 with `npm publish ./artifacts/payload-block-experiments-<version>.tgz --access public`.

The **Verify plugin** workflow runs on pull requests and pushes to `main`. It also supports manual runs. Successful runs attach the `payload-block-experiments` tarball for review.
