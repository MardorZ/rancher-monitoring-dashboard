#!/usr/bin/env bash
# A retry only needs the release, even if a newer commit has changed latest.
set -euo pipefail
: "${DOCKERHUB_TOKEN:?Set the DOCKERHUB_TOKEN repository secret}"
[[ "$GH_REPO" == "MardorZ/rancher-monitoring-dashboard" && "$GITHUB_REF" == "refs/heads/main" ]]
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
image=mardorz/rancher-monitoring-dashboard
tmp=$(mktemp -d)
cd "$tmp"
gh release download "v$VERSION" --repo "$GH_REPO" -p image.txt -p SHA256SUMS
grep -E '^[0-9a-f]{64}  image\.txt$' SHA256SUMS | sha256sum --check -
ref=$(cat image.txt)
digest=${ref##*@}
[[ "$ref" == "docker.io/$image@$digest" && "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
status=$(curl -sS --retry 3 -o tag.json -w '%{http_code}' "https://hub.docker.com/v2/namespaces/mardorz/repositories/rancher-monitoring-dashboard/tags/$VERSION")
case "$status" in
  200)
    [[ "$(jq -er '.digest' tag.json)" == "$digest" ]] || {
      echo "::error::Existing version tag differs from the release digest. Refusing to overwrite it."
      exit 1
    }
    echo "Verified existing version tag $VERSION."
    exit 0 ;;
  404) ;;
  *) echo "::error::Failed to check release tag (HTTP $status)"; exit 1 ;;
esac
trap 'docker logout >/dev/null 2>&1 || true' EXIT
printf '%s' "$DOCKERHUB_TOKEN" | docker login --username mardorz --password-stdin
unset DOCKERHUB_TOKEN
docker buildx imagetools create --tag "$image:$VERSION" "$ref"
# Verify the manifest digest returned by the registry for the new tag.
actual=$(docker buildx imagetools inspect "$image:$VERSION" --format '{{.Manifest.Digest}}')
[[ "$actual" == "$digest" ]] || { echo "::error::Unexpected image digest $actual"; exit 1; }
echo "Published **$image:$VERSION** with the verified release digest \`$digest\`" >> "$GITHUB_STEP_SUMMARY"
