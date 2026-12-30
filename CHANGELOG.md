# Changelog

## 1.6.1

- Show which cluster-wide CRDs block installation, with a direct link to the target cluster’s CRD list. Distinguish blocking definitions from related ones.
- Show Helm release annotations when available and list namespaces with existing custom resources. Flag partial results and access restrictions.
- Identify conflicting Helm releases, services and operator deployments by namespace and name.

## 1.6.0

- Add an installation wizard next to “No monitoring” for VictoriaMetrics K8s Stack and kube-prometheus-stack. Installation controls stay hidden in kiosk mode.
- Use an existing Helm repository or confirm adding the official repository to the target cluster. Select a stable chart version compatible with its Kubernetes version.
- Choose a namespace, optional Grafana and persistent storage from the cluster's StorageClasses. Review generated values alongside custom Helm settings before installing.
- Check for existing monitoring and required permissions. Follow the Rancher Helm operation and refresh the dashboard automatically when the stack starts reporting.

## 1.5.0

- Show CPU and RAM usage, total capacity and capacity-weighted percentages across reporting clusters. Keep the totals visible when filtering or rotating kiosk pages.
- Show the critical count in parentheses next to the firing alert total only when critical alerts are present.
- Shorten Kubernetes tooltips to the end-of-life countdown and date. Keep CPU and RAM tooltips to one line, including the CPU averaging period.
- Use “No monitoring” when discovery finds no matching service.

## 1.4.0

- Open firing alerts in Prometheus or vmalert through Rancher. Select an alert name to search for its rule. A matching Alertmanager is a fallback for VictoriaMetrics.
- Add a sortable Kubernetes column with upstream support badges, maintenance dates and a live end-of-life countdown, including clusters without monitoring.
- Show the selected Prometheus or VictoriaMetrics version on demand.
- Show used and total CPU cores and memory alongside the existing percentages on hover, focus or tap.
- Refresh the bundled Kubernetes support calendar during GitHub Actions builds.

## 1.3.0

- Show only firing alerts at warning severity or higher across summaries, filters and details.
- Display running pods alongside the cluster pod limit and add sortable receive and transmit rates.
- Add a fullscreen kiosk mode with larger text, automatic page rotation and pause controls.
- Remove Grafana links and routing discovery. Show “No monitoring found” for clusters without a monitoring service.
- Preserve bottom spacing when expanding a cluster and refresh every five minutes by default.

## 1.2.0

- Use English throughout the dashboard, catalog, documentation and examples.
- Display the dashboard icon in Rancher with a PNG served by the Helm repository or the Docker catalog.
- Remove the footer below the cluster table. Metric definitions are available in the guide.
- Check compatibility through the Rancher UI Extensions API.
- Automate GitHub releases, Docker image tagging and Docker Hub description updates with separate verification steps.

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
