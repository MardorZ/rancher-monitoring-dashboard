# Contributing

Open a pull request against `main`. Explain the affected monitoring setup, include tests and use synthetic examples. Do not upload kubeconfigs, private hostnames, tokens or real cluster metrics.

## Local checks

You need Node.js 24, pnpm 11, Go 1.27, Helm, tar, curl and Docker with Buildx. From the repository root, run the following commands on a Linux AMD64 development machine.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm build
python3 scripts/pages.py --local
python3 tests/pages_test.py
pnpm exec playwright install --only-shell chromium
pnpm run test:browser
sh scripts/server.sh
docker buildx build --platform linux/amd64 --load -t catalog:smoke .
sh scripts/smoke.sh catalog:smoke
```

Use `linux/arm64` for the local Docker build on ARM64. The browser test intercepts network traffic and uses synthetic data. The smoke test runs the catalog read-only on a random loopback port and verifies the Helm index, service address, compressed archive and individual plugin files.

## Source layout

- `src/index.mjs` registers one global product with the Rancher shell. The host provides Vue.
- `src/discovery.mjs` selects services and validates routes. Include counterexamples when adding a service pattern.
- `src/client.mjs` handles API requests, caching, cancellation and concurrency.
- `src/metrics.mjs` contains the PromQL expressions and result parsing.
- `scripts/build.mjs` generates `dist/catalog`. The Go server embeds that directory in two static binaries.

## GitHub Pages distribution

The primary [Helm repository](https://mardorz.github.io/rancher-monitoring-dashboard/) is deployed through GitHub Pages using the Actions source. The build downloads every stable numeric release via the GitHub CLI and verifies its chart and plugin archive against `SHA256SUMS`. It repackages the chart with public HTTPS endpoints and preserves the exact plugin bytes in both compressed and individual forms. Keep those published releases and their assets available. A missing checksum or mismatched package stops deployment.

Use `python3 scripts/pages.py --local` after a local build to test the current version. Run `python3 scripts/pages.py` with an authenticated GitHub CLI after publication to rebuild the complete site. The files are in `dist/pages`. Adjust `BASE`, `REPO` and workflow conditions before deploying a fork.

## Release from main

1. Bump the numeric version in `src/plugin.json` and `package.json` together. Update the image references in both guides and `docs/dockerhub.md`. Add release notes to `CHANGELOG.md`.
2. Run the tests and merge to main. The [workflow](.github/workflows/docker.yml) publishes only from the upstream repository. It uses a read/write Docker Hub token stored as `DOCKERHUB_TOKEN` and the job-scoped GitHub token. The release job alone can write repository contents. Only the final deployment job has Pages and OIDC write permissions.
3. Check both architectures and the digest in the release. A re-run reuses the already published version rather than overwriting it. If publication stops after a tag is pushed, first rerun the failed jobs on that same commit. A manual run on main also reuses the recorded image revision. If GitHub refuses to tag an older commit, verify the revision label on the published image, create a lightweight version tag on that exact commit with maintainer permissions and retry. The workflow checks the tag against the image before using it.

Main builds also update `latest` and a short SHA tag. The Docker Hub overview sync is optional. If the read/write token can push images but receives a 403 for repository metadata, copy `docs/dockerhub.md` into the Docker Hub overview editor. The workflow continues publishing the release and the Helm repository without additional token privileges. Use a numeric image tag in Rancher. When changing the image basename, also change the generated service endpoint and smoke test.

See the [Rancher product registration reference](https://extensions.rancher.io/extensions/next/api/nav/product-registration) and [extension catalog format](https://extensions.rancher.io/extensions/next/publishing).
