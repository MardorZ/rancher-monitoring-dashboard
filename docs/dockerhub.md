# Rancher Monitoring Dashboard

See CPU, memory, node readiness, running pods and firing alerts across Rancher clusters on one page. Open each cluster's Grafana directly from the table. The dashboard discovers new clusters automatically and uses the signed-in user's existing access.

[GitHub](https://github.com/MardorZ/rancher-monitoring-dashboard) · [Installation in German](https://github.com/MardorZ/rancher-monitoring-dashboard/blob/main/docs/README.de.md) · [Releases](https://github.com/MardorZ/rancher-monitoring-dashboard/releases) · [Report a bug](https://github.com/MardorZ/rancher-monitoring-dashboard/issues)

![Dashboard with sample clusters](https://raw.githubusercontent.com/MardorZ/rancher-monitoring-dashboard/main/docs/dashboard.png)

## Install in Rancher Manager

Tested with the Rancher 2.16 API. The dashboard interface is in German. The catalog supports Linux on AMD64 and ARM64.

1. Open **Extensions → ⋮ → Catalogs → Import Extension Catalog**.
2. Enter this public image reference. Leave image pull secrets empty.

```text
docker.io/mardorz/rancher-monitoring-dashboard:1.0.1
```

3. Select **Load**. When the repository is ready, reload Rancher and open **Extensions → Available → Monitoring Dashboard → Install**.
4. Open **Monitoring Dashboard** from the global navigation.

**If the list is empty**, the first index fetch may have run before the catalog pod was ready. Under **local → Apps → Repositories**, wait for `rancher-monitoring-dashboard-charts` to become active or choose **Refresh** on that repository. Then reload the browser tab.

## Tags and updates

Use a numeric version like `1.0.1` for the Rancher import dialog. `latest` and `sha-<12 characters>` track main builds for testing. Keep the basename `rancher-monitoring-dashboard` when mirroring this catalog. Rancher uses it to construct the internal service address.

This image serves a Helm index and UI plugin files on port 8080 as a non-root user. Rancher loads the Vue extension into your browser. The browser queries Prometheus or VictoriaMetrics through Rancher. No cluster credentials, external database or telemetry service are included.

Independent community project under the [MIT license](https://github.com/MardorZ/rancher-monitoring-dashboard/blob/main/LICENSE).
