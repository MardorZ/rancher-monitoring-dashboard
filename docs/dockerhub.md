# Rancher Monitoring Dashboard

See Kubernetes support status, CPU, memory, node readiness, pod capacity, network traffic and firing alerts across Rancher clusters on one page. Switch to kiosk mode for larger text and automatic page rotation. The dashboard discovers new clusters automatically and uses the signed-in user's existing access.

The summary shows used and total CPU cores and RAM across reporting clusters. Percentages are weighted by capacity. Critical alerts appear in parentheses when present.

Hover over a Kubernetes badge for the [upstream end-of-life date](https://kubernetes.io/releases/patch-releases/) and remaining days. Hover over the data source for its version, or CPU and RAM for used and total capacity. Expand a cluster to open firing alerts in Prometheus or vmalert and select an alert name to filter the results.

[GitHub](https://github.com/MardorZ/rancher-monitoring-dashboard) · [Helm repository](https://mardorz.github.io/rancher-monitoring-dashboard/) · [Releases](https://github.com/MardorZ/rancher-monitoring-dashboard/releases) · [Report a bug](https://github.com/MardorZ/rancher-monitoring-dashboard/issues)

![Dashboard with sample clusters](https://raw.githubusercontent.com/MardorZ/rancher-monitoring-dashboard/main/docs/dashboard.png)

## Install with automatic update discovery

In the **local** Rancher cluster, open **Apps → Repositories** and add the public HTTP(S) Helm repository below as `monitoring-dashboard`.

```text
https://mardorz.github.io/rancher-monitoring-dashboard/
```

Once active, reload Rancher and install **Monitoring Dashboard** from **Extensions → Available**. After repository refreshes, new versions appear under **Installed → Upgrade**. If you already use the Docker catalog, follow the [one-time migration instructions](https://github.com/MardorZ/rancher-monitoring-dashboard#switching-from-a-docker-catalog).

## Install a monitoring stack

Select **(Install)** next to **No monitoring** to deploy VictoriaMetrics K8s Stack or kube-prometheus-stack. Choose a trusted repository, chart version, namespace, optional Grafana and a StorageClass from that cluster. Review the Helm values before confirming. Adding a repository is a separate action that persists if you cancel. The [installation guide](https://github.com/MardorZ/rancher-monitoring-dashboard#install-monitoring-on-a-cluster) covers permissions, storage and troubleshooting.

## Alternative using this Docker image

The catalog supports Linux on AMD64 and ARM64. Rancher Manager must support the v3 UI Extensions API.

1. Open **Extensions → ⋮ → Catalogs → Import Extension Catalog**.
2. Enter this public image reference. Leave image pull secrets empty.

```text
docker.io/mardorz/rancher-monitoring-dashboard:1.6.0
```

3. Select **Load**. When the repository is ready, reload Rancher and open **Extensions → Available → Monitoring Dashboard → Install**.
4. Open **Monitoring Dashboard** from the global navigation.

**If the list is empty**, the first index fetch may have run before the catalog pod was ready. Under **local → Apps → Repositories**, wait for `rancher-monitoring-dashboard-charts` to become active or choose **Refresh** on that repository. Then reload the browser tab.

## Tags and updates

Use the numeric tag from the [latest release](https://github.com/MardorZ/rancher-monitoring-dashboard/releases/latest) in the Rancher import dialog. `latest` and `sha-<12 characters>` track main builds for testing. Keep the basename `rancher-monitoring-dashboard` when mirroring this catalog. Rancher uses it to construct the internal service address.

This image serves a Helm index and UI plugin files on port 8080 as a non-root user. Rancher loads the Vue extension into your browser. The browser queries Prometheus or VictoriaMetrics through Rancher. No cluster credentials, external database or telemetry service are included.

Independent community project under the [MIT license](https://github.com/MardorZ/rancher-monitoring-dashboard/blob/main/LICENSE).
