# Rancher Monitoring Dashboard

[![Build and publish](https://github.com/MardorZ/rancher-monitoring-dashboard/actions/workflows/docker.yml/badge.svg?branch=main)](https://github.com/MardorZ/rancher-monitoring-dashboard/actions/workflows/docker.yml)
[![GitHub release](https://img.shields.io/github/v/release/MardorZ/rancher-monitoring-dashboard?label=release)](https://github.com/MardorZ/rancher-monitoring-dashboard/releases/latest)
[![Docker pulls](https://img.shields.io/docker/pulls/mardorz/rancher-monitoring-dashboard)](https://hub.docker.com/r/mardorz/rancher-monitoring-dashboard)
[![License](https://img.shields.io/badge/license-MIT-2563eb)](LICENSE)

Compare CPU and memory usage, track Kubernetes support dates and open firing alerts across clusters. **Monitoring Dashboard** adds a single view to Rancher's global navigation. It discovers Prometheus and VictoriaMetrics across the clusters you can access, including new clusters as they appear.

[Helm repository](https://mardorz.github.io/rancher-monitoring-dashboard/) · [Docker Hub](https://hub.docker.com/r/mardorz/rancher-monitoring-dashboard) · [Changelog](CHANGELOG.md) · [Releases](https://github.com/MardorZ/rancher-monitoring-dashboard/releases)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/dashboard-dark.png">
  <img src="docs/dashboard.png" alt="Example Rancher dashboard with CPU and RAM history, node readiness, pod capacity, network throughput and firing alerts. All data is synthetic.">
</picture>

## Install from the Helm repository

Use Rancher Manager with the v3 UI Extensions API and an account that can manage repositories and extensions. The management cluster needs HTTPS access to `mardorz.github.io`.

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
docker.io/mardorz/rancher-monitoring-dashboard:1.6.1
```

3. Select **Load**. After the Helm repository becomes active, reload Rancher and open **Extensions → Available**.
4. Choose **Monitoring Dashboard → Install**. Reload if prompted. Open **Monitoring Dashboard** from the global navigation.

> [!TIP]
> **Catalog active but extension missing?** The pod may have started after Rancher's first index request. Go to **local → Apps → Repositories**. Wait for `rancher-monitoring-dashboard-charts` to become active or use **⋮ → Refresh** on that repository. Reload the browser tab and check **Available** again.

### Maintaining the Docker catalog

- **Future releases** — update the catalog Deployment image to the published numeric tag, refresh its Helm repository and use the extension upgrade action. Keep the catalog service available while the extension is installed.
- **Mirrors** — preserve the image basename `rancher-monitoring-dashboard`. The chart uses the service name Rancher derives from it. The standalone Helm chart requires the matching catalog service.
- **Removal** — uninstall the extension in **Installed**, then remove its catalog if it is no longer needed.

## Install monitoring on a cluster

Select **(Install)** next to **No monitoring** in a cluster row. The wizard works on one target cluster at a time. It checks for existing monitoring services, Helm releases, operators and custom resource definitions (CRDs). Investigate any conflicts in Rancher before installing another stack. The wizard is hidden in kiosk mode.

1. **Source** — choose [VictoriaMetrics K8s Stack](https://docs.victoriametrics.com/helm/victoria-metrics-k8s-stack/) (`victoria-metrics-k8s-stack`, release `vmks`) or [kube-prometheus-stack](https://github.com/prometheus-community/helm-charts/blob/main/charts/kube-prometheus-stack/README.md) (release `kps`). Use an existing trusted repository or select **Add repository & continue**. This creates a cluster-wide Helm repository on the target cluster. The repository stays there if you cancel later.
2. **Configure** — choose a namespace (default `monitoring`) and a chart version. The wizard selects the latest stable version matching the chart's declared Kubernetes requirements. Grafana is optional and enabled by default.
3. **Review** — check the cluster name and ID, namespace, chart, storage and generated Helm values. The wizard checks permissions and verifies the target again before submission. These charts install cluster-wide resources, including roles and CRDs.
4. **Install** — select **Install on** followed by the cluster name. Rancher creates the release in the selected namespace. The wizard creates the namespace first if needed. Minimize the dialog and return with **Install status** to follow progress. After deployment, the dashboard checks for metrics automatically.

![Monitoring configuration with a sample cluster and its default StorageClass](docs/install.png)

### Storage and advanced settings

The wizard reads StorageClasses from the target cluster. With exactly one default, it preselects that class and **20 GiB** for metrics. Otherwise persistence starts off. To enable it, choose a class that supports a `ReadWriteOnce` claim and enter a size in GiB. Check the provisioner, capacity and replication policy before deploying. Without persistence, replacing a pod can discard its metric history. Grafana storage is configured separately through chart values.

Use **Advanced Helm values** for chart-specific settings such as retention. Supply a single YAML mapping with unique keys. Leave the namespace, Grafana switch and metric storage to the wizard. Switching stacks clears custom values. Use trusted values and reference existing Secrets for credentials.

### Troubleshooting and removal

**Monitoring CRDs already exist** means the wizard detected definitions for a monitoring stack. CRDs apply to the whole cluster, so selecting a different installation namespace will not resolve this conflict. Expand **CRDs and usage** to see which definitions block installation, which are related and where custom resources exist. The Helm release and its namespace appear only when recorded in the CRD annotations. They can differ from the namespaces where resources live.

The read-only usage check samples up to 100 resources per definition in the affected API groups. It marks incomplete checks, including access denials. Use **Open CRDs in Rancher** to investigate. Even an empty CRD may be managed by another deployment. Deleting a CRD also deletes its custom resources across namespaces. After resolving the conflict, choose **Retry checks**.

If an installation stalls or fails, inspect **Apps → Recent Operations** and **Installed Apps** before retrying. Closing the page leaves submitted Helm operations running in Rancher. Manage upgrades and uninstalls through **Installed Apps**. The wizard never deletes resources. A namespace, volumes, CRDs or a repository can remain after an uninstall. Check ownership and data retention before cleaning them up.

## Kiosk mode

Select **Kiosk** on a desktop or TV to fill the screen with a larger table. The dashboard keeps your filters and sort order. For a wall display, try **Reporting** to focus on clusters with metrics or **Needs attention** to follow active problems.

If the rows do not fit, the view moves to the next page every 15 seconds. Use the arrows to change pages, pause rotation, or expand a cluster to keep it on screen. Select **Exit kiosk** or press **Esc** to return. When a browser blocks fullscreen, kiosk mode fills the current window.

[Preview kiosk mode](docs/kiosk.png)

## What the dashboard shows

The summary covers all reporting clusters, even when the table is filtered. **CPU cores** and **RAM** show used and total capacity alongside a percentage. The dashboard adds the unrounded usage and capacity before calculating each percentage. A cluster contributes to a metric only when it reports both values. Hover over a capacity tile to check how many clusters contributed.

**Firing alerts** shows the total number of firing instances at warning severity or higher. If any have severity `critical` or `crit`, their count appears in parentheses, for example **12 (3 critical)**.

| Column | Meaning |
| --- | --- |
| Kubernetes | Sort by version or search for a release. Hover, focus or tap a badge to see the end-of-life date and the days remaining or elapsed. |
| Data source | Hover, focus or tap to see the selected service and the version it reports. |
| CPU and RAM | Hover, focus or tap for used / total logical cores and memory. CPU measures non-idle time over five minutes. Used memory is total minus available RAM. Charts cover 1, 6 or 24 hours. |
| Ready nodes | Ready nodes / total nodes. Expand a row to see pending pods and offline scrape targets. |
| Pods | Running pods / total pod slots across all nodes. The limit uses allocatable pods per node, falling back to capacity where needed. It includes unready nodes. A missing limit stays blank. |
| Network | ↓ received and ↑ transmitted per second, averaged over five minutes. Click the header to sort by combined throughput. |
| Alerts | Firing instances at warning severity or higher, grouped by name and severity. Expand a row and open **Firing alerts** using the adjacent link, or select an alert name to search for its rule. |

### Kubernetes support

The version comes from Rancher even for clusters without monitoring. Green indicates standard support, yellow marks maintenance mode and red marks end of life. Gray indicates an unknown schedule. The badge follows the [upstream Kubernetes schedule](https://kubernetes.io/releases/patch-releases/) for the minor release. A distribution's own support window may differ. The dates ship with the extension. The countdown updates at midnight UTC without contacting an external site. Upgrade the extension to pick up new schedules.

### Metrics and alert links

Capacity covers the same reporting cores and hosts used for each percentage. For example, 10% of 30 logical cores appears as **3 / 30 cores**. RAM uses GiB or MiB. Only hosts with both total and available memory samples contribute.

Links open the selected Prometheus server or a matching vmalert service in a new tab through Rancher's service proxy. For VictoriaMetrics, a matching Alertmanager can serve as a fallback. Discovery looks in the same namespace and uses release labels where available. If no suitable target is found, the alert names stay visible as text. Proxy permissions, custom URL prefixes and the target UI's support for filters can affect these links.

Network rates use Node Exporter counters on common Ethernet, Wi-Fi and InfiniBand interfaces. Bonds and teams provide a fallback when a node exposes no matching ports. Inter-node traffic contributes to both directions. Loopback and common container interfaces are excluded. Custom interface names may be missing.

Recognized severity labels are `warning`, `warn`, `error`, `high`, `major`, `critical`, `crit`, `fatal`, `emergency`, `emerg` and `disaster` regardless of case. Other labels, unlabeled alerts, Watchdog and DeadMansSwitch are excluded. Alertmanager silences are not reflected. If the backend exposes no ALERTS series, the count is unknown.

Select a cluster name to inspect its data source and alerts. Use **Needs attention** to filter for failed or partial queries, active alerts, unready nodes or offline scrape targets. A dash means a value was unavailable. **No monitoring** means discovery found no recognized monitoring service. A failed query or denied request is shown separately.

## Discovery and access

The browser lists the clusters visible in the Rancher session on each refresh. It queries up to three clusters at a time and caches service discovery for five minutes. **Refresh** refreshes discovery immediately. The default polling interval is five minutes. Polling pauses on hidden tabs.

- The extension recognizes common service names, labels and ports for Prometheus, VictoriaMetrics Single and VMSelect (tenant 0). It tries up to four candidates and uses the first reporting metrics. Service discovery ignores ExternalName aliases, agents and exporters.
- Version lookups run on demand and are cached for five minutes. Prometheus reports its version via `/api/v1/status/buildinfo`. For VictoriaMetrics the dashboard reads `vm_app_version` from the selected process's own `/metrics` endpoint. If access or version data is missing, monitoring continues with the version marked unavailable.
- The queries assume each backend reports on its own cluster. Shared backends can duplicate values. Node Exporter, kube-state-metrics and the ALERTS series provide different parts of the dashboard. Missing metrics remain blank.
- Users need permission to list accessible clusters, list services and read the appropriate service proxies. No extra privileges are granted by the chart.

GitHub Pages serves the Helm index, chart archives and versioned UI files over HTTPS. The optional Docker catalog serves the same UI files on port 8080 as a non-root user. Dashboard discovery and polling are read-only. The optional installer uses the signed-in user's existing Rancher permissions and requires separate confirmation for adding a repository and installing a stack. The extension includes no credentials or external analytics. See [Security](SECURITY.md).

## Builds and releases

Pull requests run discovery tests, a Chromium dashboard test and a live local Helm smoke test. Each successful push to `main` publishes `latest` and `sha-<12 characters>` to Docker Hub. For a new version, the workflow creates a GitHub release with a chart, plugin archive, image digest and checksums. It assigns the numeric Docker tag to that exact image and verifies the digest. A separate job updates the Docker Hub overview and checks the public result.

GitHub Actions rebuilds the public Helm repository from verified stable release archives, preserving older versions. The attached Docker chart and the Helm repository chart have different plugin endpoints. For image imports use a numeric tag. See [Contributing](CONTRIBUTING.md) to build locally or publish a release.

Independent community project under the [MIT license](LICENSE).
