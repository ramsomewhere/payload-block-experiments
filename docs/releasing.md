# Publish to npm from GitHub Releases

The [Publish to npm workflow](https://github.com/ramsomewhere/payload-block-experiments/actions/workflows/publish.yml) publishes `payload-block-experiments` when a GitHub release is published. The tag supplies the npm version. The workflow sets the plugin version and the example app's workspace dependency in the runner's checkout.

1. Merge the changes and update the [changelog](../packages/payload-block-experiments/CHANGELOG.md). Choose a new SemVer version higher than the current npm `latest`.
2. To rehearse, select **Run workflow** in **Publish to npm**, choose the intended commit's branch and enter the proposed tag. A manual run performs the checks and an npm dry run only.
3. [Create a release](https://github.com/ramsomewhere/payload-block-experiments/releases/new) targeting the tested commit. Use a tag such as `v0.1.1` for a stable version or `v0.2.0-beta.1` for a prerelease. The leading `v` is optional.
4. Click **Publish release**. Stable releases use the npm `latest` tag. A prerelease suffix or GitHub's **Set as a pre-release** option selects `next`. Use a distinct version for each publication, including the final stable release.

The workflow runs the [verification suite](../.github/workflows/verify.yml) on the tagged commit. It tests the packed plugin in a clean consumer, checks types, runs unit tests, builds the app, and exercises migrations, browser flows and analytics. A separate job downloads that same tarball, checks the package name and version, and publishes it with provenance through [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/).

The trusted publisher is scoped to `ramsomewhere/payload-block-experiments` and `publish.yml`. Keep the filename in sync with npm's settings. The private example app stays outside the tarball.

Check the [Actions run](https://github.com/ramsomewhere/payload-block-experiments/actions/workflows/publish.yml) and confirm the version with `npm view payload-block-experiments dist-tags`. If a run fails before publication, fix the cause and rerun it for the same commit, or publish a new release for a changed commit. Existing npm versions cannot be overwritten.
