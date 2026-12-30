# Contributing

Open a pull request against `main`. Explain the affected monitoring setup, include tests and use synthetic examples. Do not upload kubeconfigs, private hostnames, tokens or real cluster metrics.

## Local checks

You need Node.js 24, pnpm 11, Go 1.27, Helm, tar, curl and Docker with Buildx. From the repository root, run the following commands on a Linux AMD64 development machine.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm build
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

## Release from main

1. Bump the numeric version in `src/plugin.json` and `package.json` together. Update the image references in both guides and `docs/dockerhub.md`. Add release notes to `CHANGELOG.md`.
2. Run the tests and merge to main. The [workflow](.github/workflows/docker.yml) publishes only from the upstream repository. It uses a read/write Docker Hub token stored as `DOCKERHUB_TOKEN` and the job-scoped GitHub token. The release job alone can write repository contents.
3. Check both architectures and the digest in the release. A re-run reuses the already published version rather than overwriting it. Start **Actions → Build and publish → Run workflow** on main to recover a missing release.

Main builds also update `latest`, a short SHA tag and the Docker Hub overview. Use a numeric image tag in Rancher. When changing the image basename, also change the generated service endpoint and smoke test.

See the [Rancher product registration reference](https://extensions.rancher.io/extensions/next/api/nav/product-registration) and [extension catalog format](https://extensions.rancher.io/extensions/next/publishing).
