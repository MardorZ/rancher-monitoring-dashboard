# Security

Use [private vulnerability reporting](https://github.com/MardorZ/rancher-monitoring-dashboard/security/advisories/new) for suspected vulnerabilities in the current release. Include the affected version, prerequisites and a minimal reproduction with synthetic data. Keep credentials, private URLs, screenshots of real workloads and customer metrics out of reports.

The extension runs with the signed-in Rancher user's access. Review extensions and registry sources before installing them. For the public Helm repository, verify the HTTPS hostname and repository path before adding it. The Pages workflow verifies release checksums before publishing. For the Docker catalog, use a numeric image tag and verify the digest in the matching GitHub release. Review Grafana destinations before opening them, especially in clusters with multiple tenants.

The browser needs the list of accessible clusters, permission to list services and permission to read the relevant service proxies. Routing objects are optional. No service account or monitoring token is configured by the chart. The static server never queries the Kubernetes API.

Only main builds in the upstream repository receive the Docker Hub secret. Pull requests run tests on synthetic data without deployment credentials. Rotate the dedicated read/write token in Docker Hub and replace the GitHub Actions secret if you suspect exposure.
