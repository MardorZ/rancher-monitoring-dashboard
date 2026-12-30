#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${DOCKERHUB_TOKEN:?Set the DOCKERHUB_TOKEN repository secret}"
[[ "$GITHUB_REPOSITORY" == "MardorZ/rancher-monitoring-dashboard" && "$GITHUB_REF" == "refs/heads/main" ]]
if [[ "$(gh api "repos/$GITHUB_REPOSITORY/commits/main" --jq .sha)" != "$GITHUB_SHA" ]]; then
  echo 'Skipping an outdated commit. A newer main build is queued.' >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi
version=$(node -p 'require("./src/plugin.json").version')
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ "$version" == "$(node -p 'require("./package.json").version')" ]]
image=mardorz/rancher-monitoring-dashboard
trap 'docker logout >/dev/null 2>&1 || true' EXIT
printf '%s' "$DOCKERHUB_TOKEN" | docker login --username mardorz --password-stdin
unset DOCKERHUB_TOKEN
# Only give the image a numeric tag once GitHub has published the matching release.
docker buildx build --platform linux/amd64,linux/arm64 \
  --build-arg "VERSION=$version" --build-arg "REVISION=$GITHUB_SHA" \
  --provenance=false --sbom=false --metadata-file dist/image.json \
  -t "$image:sha-${GITHUB_SHA:0:12}" -t "$image:latest" --push .
digest=$(jq -er '."containerimage.digest"' dist/image.json)
[[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
docker buildx imagetools inspect --raw "$image@$digest" | jq -e \
  '([.manifests[].platform.architecture] | sort) == ["amd64","arm64"]'
echo "Published **$image:sha-${GITHUB_SHA:0:12}** and **latest** on \`$digest\`" >> "$GITHUB_STEP_SUMMARY"
{
  echo "digest=$digest"
  echo "version=$version"
  if ! gh release view "v$version" --repo "$GITHUB_REPOSITORY" >/dev/null 2>&1; then
    echo 'publish_release=true'
  fi
} >> "$GITHUB_OUTPUT"
