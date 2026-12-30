# Changelog

## 1.1.0

- Add a [public Helm repository](https://mardorz.github.io/rancher-monitoring-dashboard/) with versioned UI files and automatic update discovery in Rancher.
- Publish all stable release versions with GitHub Actions. Keep the existing Docker catalog available for internal registries.
- Verify release checksums, endpoint URLs and plugin file integrity before publication.

## 1.0.1

- Publish the catalog as `mardorz/rancher-monitoring-dashboard` with a matching internal Kubernetes service address.
- Add a tested multi-platform release workflow, Docker Hub overview and installation guides.
- Explain the initial repository retry when Rancher starts indexing before the catalog pod is ready.

## 1.0.0

- Initial catalog under the earlier image name `mardorz/ui-extension-monitoring-dashboard`.
- Discover Prometheus, VictoriaMetrics and Grafana across the signed-in user's Rancher clusters.
- Display resource history, node readiness, pod counts and grouped alerts.
