#!/usr/bin/env bash
# Export the exact chart and UI files served by the published multi-arch image.
set -euo pipefail
version=$1
digest=$2
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
image="docker.io/mardorz/rancher-monitoring-dashboard@$digest"
docker pull "$image"
revision=$(docker image inspect "$image" --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}')
[[ "$revision" =~ ^[0-9a-f]{40}$ ]]
echo "revision=$revision" >> "$GITHUB_OUTPUT"
cid=$(docker run --rm -d --read-only --cap-drop=ALL --security-opt=no-new-privileges -p 127.0.0.1::8080 "$image")
trap 'docker stop --time 2 "$cid" >/dev/null' EXIT
base="http://$(docker port "$cid" 8080/tcp | head -n1)"
mkdir -p dist/release
awk -v heading="## $version" '/^## / {active=($0==heading)} active && /^- /' CHANGELOG.md > dist/release/changes.md
test -s dist/release/changes.md
cd dist/release
curl -fsS --retry 4 --retry-connrefused "$base/index.yaml" >/dev/null
helm pull --repo "$base" monitoring-dashboard --version "$version"
helm template monitoring-dashboard "monitoring-dashboard-$version.tgz" -n cattle-ui-plugin-system > /dev/null
curl -fsS "$base/plugin/monitoring-dashboard-$version.tgz" -o "ui-plugin-$version.tgz"
tar -tzf "ui-plugin-$version.tgz" | grep -Fx "$version/plugin/monitoring-dashboard-$version.umd.min.js"
printf '%s\n' "$image" > image.txt
sha256sum ./*.tgz image.txt > SHA256SUMS
