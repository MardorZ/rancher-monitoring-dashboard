# Security

Use [private vulnerability reporting](https://github.com/MardorZ/rancher-monitoring-dashboard/security/advisories/new) for suspected vulnerabilities in the current release. Include the affected version, prerequisites and a minimal reproduction with synthetic data. Keep credentials, private URLs, screenshots of real workloads and customer metrics out of reports.

The extension runs with the signed-in Rancher user's access. Review extensions and registry sources before installing them. For the public Helm repository, verify the HTTPS hostname and repository path before adding it. The Pages workflow verifies release checksums before publishing. For the Docker catalog, use a numeric image tag and verify the digest in the matching GitHub release. Kiosk mode uses the current browser session and respects its expiration. Use a dedicated read-only Rancher account for shared screens.

The browser needs the list of accessible clusters, permission to list services and permission to read the relevant service proxies. No service account or monitoring token is configured by the chart. The static server never queries the Kubernetes API.

Opening the optional installation wizard also reads the target cluster's version, repositories, Helm apps, StorageClasses, namespaces, deployments and custom resource definitions. The wizard submits Kubernetes SelfSubjectAccessReviews for key permissions. Admission policies and chart-specific requirements can still block a deployment. The extension grants no additional roles to the user.

Adding a repository creates a ClusterRepo after explicit confirmation. Confirming an install can create a namespace and submit a Rancher Helm operation. Both actions use the current user's session through same-origin Rancher endpoints. The monitoring charts can install privileged workloads, cluster-wide permissions, CRDs and persistent volumes. Review the target, repository, version and values carefully. Use trusted charts and values only. Keep credentials out of the editor and reference existing Secrets where supported. Values may be retained in Helm releases and operation records.

When a CRD blocks installation, the wizard reads API discovery and requests custom resource metadata in the affected monitoring groups. The usage check is read-only and respects the session's permissions. It never removes CRDs.

Pull requests run tests on synthetic data without deployment credentials. The upstream publishing workflow uses two separate GitHub Actions secrets on `main`.

- `DOCKERHUB_TOKEN` grants read and write access for image publication.
- `DOCKERHUB_DESCRIPTION_TOKEN` updates repository metadata. Docker Hub groups this permission with delete access for personal tokens. The workflow passes it only to the description step in a separate job. That step reads and updates the two description fields.

Review changes to the publishing workflow and overview script carefully. If you suspect exposure, revoke the affected token in Docker Hub and replace the corresponding Actions secret.
