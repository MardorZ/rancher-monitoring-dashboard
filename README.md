# Rancher Monitoring Dashboard

[![Build and publish](https://github.com/MardorZ/rancher-monitoring-dashboard/actions/workflows/docker.yml/badge.svg?branch=main)](https://github.com/MardorZ/rancher-monitoring-dashboard/actions/workflows/docker.yml)
[![GitHub release](https://img.shields.io/github/v/release/MardorZ/rancher-monitoring-dashboard?label=release)](https://github.com/MardorZ/rancher-monitoring-dashboard/releases/latest)
[![Docker pulls](https://img.shields.io/docker/pulls/mardorz/rancher-monitoring-dashboard)](https://hub.docker.com/r/mardorz/rancher-monitoring-dashboard)
[![License](https://img.shields.io/badge/license-MIT-2563eb)](LICENSE)

See which clusters need attention without switching between Rancher projects. This global Rancher UI extension discovers Prometheus, VictoriaMetrics and Grafana, then displays one row per cluster. The dashboard interface is in German.

[Deutsche Anleitung](docs/README.de.md) · [Docker Hub](https://hub.docker.com/r/mardorz/rancher-monitoring-dashboard) · [Changelog](CHANGELOG.md) · [Releases](https://github.com/MardorZ/rancher-monitoring-dashboard/releases)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dashboard-dark.png">
  <img src="docs/dashboard.png" alt="Example Rancher dashboard with CPU and RAM history, node readiness, running pods, firing alerts and Grafana links. All data is synthetic.">
</picture>

## Install from the Helm repository

For Rancher Manager 2.16+ in the 2.x series with the v3 Extensions API. The management cluster needs HTTPS access to `mardorz.github.io`. Use an account that can manage repositories and extensions.

1. Open the **local** cluster, go to **Apps → Repositories** and add an HTTP(S) Helm repository.
2. Name it `monitoring-dashboard`. Paste this public URL and save. No credentials are required.

```text
https://mardorz.github.io/rancher-monitoring-dashboard/
```

3. When the repository is **Active**, reload Rancher and open **Extensions → Available**.
4. Choose **Monitoring Dashboard → Install** from the `monitoring-dashboard` repository. Open the dashboard from the global navigation.

**Updates** appear under **Extensions → Installed → Upgrade** after Rancher refreshes the Helm index. To check now, use **⋮ → Refresh** on the repository and reload Rancher. Upgrades remain an administrator decision.

[Repository home](https://mardorz.github.io/rancher-monitoring-dashboard/) · [Helm index](https://mardorz.github.io/rancher-monitoring-dashboard/index.yaml)

### Switching from a Docker catalog

Adding the Helm repository leaves the existing installation attached to its original repository. For a one-time migration, first verify the new repository is active, then uninstall the old extension under **Installed**. Remove the old catalog if no longer needed. Install **Monitoring Dashboard** from the new `monitoring-dashboard` repository. You may briefly see two entries when both repositories are present. This switch only replaces the Rancher UI extension.

### Alternative for an internal registry

For installations without access to GitHub Pages, the Docker catalog serves the extension and the chart inside the management cluster. It supports Linux **amd64** and **arm64**.

1. Open **Extensions → ⋮ → Catalogs → Import Extension Catalog**.
2. Paste the following value into **Catalog Image Reference**. Leave **Image Pull Secrets** empty for the public image.

```text
docker.io/mardorz/rancher-monitoring-dashboard:1.1.0
```

3. Select **Load**. After the Helm repository becomes active, reload Rancher and open **Extensions → Available**.
4. Choose **Monitoring Dashboard → Install**. Reload if prompted. Open **Monitoring Dashboard** from the global navigation.

> [!TIP]
> **Catalog active but extension missing?** The pod may have started after Rancher's first index request. Go to **local → Apps → Repositories**. Wait for `rancher-monitoring-dashboard-charts` to become active or use **⋮ → Refresh** on that repository. Reload the browser tab and check **Available** again.

### Maintaining the Docker catalog

- **From the original 1.0.0 catalog** — if the extension is installed, uninstall it before removing its old catalog. Import the new image above, then install the extension from the new repository. Both catalogs provide the same plugin name but use different Kubernetes services.
- **Future releases** — update the catalog Deployment image to the published numeric tag, refresh its Helm repository and use the extension upgrade action. Keep the catalog service available while the extension is installed.
- **Mirrors** — preserve the image basename `rancher-monitoring-dashboard`. The chart uses the service name Rancher derives from it. The standalone Helm chart requires the matching catalog service.
- **Removal** — uninstall the extension in **Installed**, then remove its catalog if it is no longer needed.

## What the dashboard shows

| Column | Meaning |
| --- | --- |
| CPU and RAM | Non-idle CPU time over five minutes, averaged across cores, and memory used relative to total RAM. Charts cover 1, 6 or 24 hours. |
| Nodes and pods | Ready / total nodes and running pods. Expand a row to see pending pods and offline scrape targets. |
| Alerts | Firing instances grouped by alert name and severity. Watchdog and DeadMansSwitch are excluded. Alertmanager silences are not reflected. |
| Grafana | Opens a matching HTTPS route or the Rancher service proxy. You can override it with an HTTPS address for the browser tab. |

Select a cluster name to inspect its data source and alerts. Use **Auffällig** to filter for failed or partial queries, active alerts, unready nodes or offline scrape targets. An em dash means a value was unavailable. The totals cover all clusters with reported data, even when the table is filtered.

## Discovery and access

The browser lists the clusters visible in the Rancher session on each refresh. It queries up to three clusters at a time and caches service discovery for five minutes. **Aktualisieren** refreshes discovery immediately. The default polling interval is one minute. Polling pauses on hidden tabs.

- The extension recognizes common service names, labels and ports for Prometheus, VictoriaMetrics Single and VMSelect (tenant 0). It tries up to four candidates and uses the first reporting metrics. Service discovery ignores ExternalName aliases, agents and exporters.
- The queries assume each backend reports on its own cluster. Shared backends can duplicate values. Node Exporter, kube-state-metrics and the ALERTS series provide different parts of the dashboard. Missing metrics remain blank.
- Grafana discovery is independent of metric discovery. The extension supports Ingress, Traefik IngressRoute and Gateway API HTTPRoute. Grafana may still require sign-in.
- Users need permission to list accessible clusters, list services and read the appropriate service proxies. Routing resource access is optional. No extra privileges are granted by the chart.

GitHub Pages serves the Helm index, chart archives and versioned UI files over HTTPS. The optional Docker catalog serves the same UI files on port 8080 as a non-root user. The Vue extension sends read-only requests through the user's existing Rancher session. There are no embedded credentials, external analytics or per-cluster deployments. See [Security](SECURITY.md).

## Builds and releases

Pull requests run discovery tests, a Chromium dashboard test and a live local Helm smoke test. Each successful push to `main` publishes `latest` and `sha-<12 characters>` to Docker Hub. New version numbers also publish the numeric image tag and a GitHub release containing the matching chart, plugin archive, digest and checksums. Existing version tags are preserved.

GitHub Actions rebuilds the public Helm repository from verified stable release archives, preserving older versions. The attached Docker chart and the Helm repository chart have different plugin endpoints. For image imports use a numeric tag. See [Contributing](CONTRIBUTING.md) to build locally or publish a release.

Independent community project under the [MIT license](LICENSE).
