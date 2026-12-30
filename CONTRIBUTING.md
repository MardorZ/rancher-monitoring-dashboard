# Contributing

Open a pull request against `main`. Explain the affected monitoring setup, include tests and use synthetic examples. Do not upload kubeconfigs, private hostnames, tokens or real cluster metrics.

## Local checks

You need Node.js 24, pnpm 11, Go 1.27, Python 3 with PyYAML, Helm, tar, curl and Docker with Buildx. From the repository root, run the following commands on a Linux AMD64 development machine.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm build
python3 scripts/pages.py --local
python3 tests/pages_test.py
python3 tests/overview_test.py
pnpm exec playwright install --only-shell chromium
pnpm run test:browser
sh scripts/server.sh
docker buildx build --platform linux/amd64 --load -t catalog:smoke .
sh scripts/smoke.sh catalog:smoke
```

Use `linux/arm64` for the local Docker build on ARM64. The browser test intercepts network traffic and uses synthetic data. Use the resulting `dist/light.png`, `dist/dark.png` and `dist/kiosk.png` to refresh the previews in `docs/`. To regenerate the catalog PNG after changing `src/icon.svg`, run `node scripts/icon.mjs` before building. The smoke test runs the catalog read-only on a random loopback port and verifies the Helm index, service address, compressed archive and individual plugin files.

The browser suite also tests the install wizard against simulated Rancher responses. Use `dist/install.png` for the configuration preview. Keep all test runs isolated from real clusters and use synthetic data for screenshots.

## Source layout

- `src/index.mjs` registers one global product with the Rancher shell. The host provides Vue.
- `src/discovery.mjs` selects monitoring services. Include counterexamples when adding a service pattern.
- `src/client.mjs` handles API requests, caching, cancellation and concurrency.
- `src/InstallWizard.vue` renders the four installation steps. `src/install-config.mjs` selects chart versions, validates YAML and generates values. `src/installer.mjs` checks the target cluster and submits and follows Rancher operations.
- `src/kiosk.mjs` manages fullscreen, page sizing and rotation.
- `src/lifecycle.mjs` matches Rancher's reported version to the bundled upstream dates. Run `pnpm update:support` to refresh `src/support.json` from the [Kubernetes release data](https://github.com/kubernetes/website/tree/main/data/releases). GitHub Actions also refreshes this schedule at build time and uses the checked-in copy if the download or validation fails. Local builds use the bundled dates by default.
- `src/metrics.mjs` contains the PromQL expressions and result parsing.
- `scripts/build.mjs` generates `dist/catalog`. The Go server embeds that directory in two static binaries.

## GitHub Pages distribution

The primary [Helm repository](https://mardorz.github.io/rancher-monitoring-dashboard/) is deployed through GitHub Pages using the Actions source. The build downloads every stable numeric release via the GitHub CLI and verifies its chart and plugin archive against `SHA256SUMS`. It repackages the chart with public HTTPS endpoints and preserves the exact plugin bytes in both compressed and individual forms. Keep those published releases and their assets available. A missing checksum or mismatched package stops deployment.

Use `python3 scripts/pages.py --local` after a local build to test the current version. Run `python3 scripts/pages.py` with an authenticated GitHub CLI after publication to rebuild the complete site. The files are in `dist/pages`. Adjust `BASE`, `REPO` and workflow conditions before deploying a fork.

## Release from main

1. Bump the numeric version in `src/plugin.json` and `package.json` together. Update the image references in `README.md` and `docs/dockerhub.md`. Add a `## X.Y.Z` section with bullet points to `CHANGELOG.md`.
2. Run the tests and merge to main. The [workflow](.github/workflows/docker.yml) tests the catalog and publishes `latest` and a short SHA tag on Docker Hub.
3. For a new version, the release job checks that the image was built from the workflow commit. It publishes the verified archives, checksums, image digest and changelog entries on GitHub.
4. The image job reads the published digest and assigns the numeric tag. It verifies existing tags and stops on a mismatch. Rerunning the workflow preserves earlier releases.
5. The Helm repository and Docker Hub overview publish independently. The overview job verifies both public descriptions after updating them. A failed overview can be retried without rebuilding the image.

Configure `DOCKERHUB_TOKEN` with read and write permissions for the image jobs. Store a separate Docker Hub token with repository management permissions in `DOCKERHUB_DESCRIPTION_TOKEN`. Only the overview step receives it. Only the release job can write GitHub repository contents. The Pages deployment job alone has Pages and OIDC write permissions.

See the [Rancher product registration reference](https://extensions.rancher.io/extensions/next/api/nav/product-registration) and [extension catalog format](https://extensions.rancher.io/extensions/next/publishing).
