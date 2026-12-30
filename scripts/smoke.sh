#!/bin/sh
# Serve the ECI and exercise both retrieval paths used by Rancher.
set -eu
cd "$(dirname "$0")/.."
image="${1:?Pass the Docker image tag}"
version="$(node -p 'require("./src/plugin.json").version')"
name="monitoring-dashboard"
id="$name-$version"
mkdir -p dist/check
export HELM_CACHE_HOME="$PWD/dist/check/cache" HELM_CONFIG_HOME="$PWD/dist/check/config" HELM_DATA_HOME="$PWD/dist/check/data"
cid="$(docker run --rm --pull=never --detach --read-only --cap-drop=ALL --security-opt=no-new-privileges -p 127.0.0.1::8080 "$image")"
trap 'docker stop --time 2 "$cid" >/dev/null' EXIT
base="http://$(docker port "$cid" 8080/tcp | head -n1)"
curl -fsS --retry 4 --retry-connrefused "$base/index.yaml" | cmp - dist/catalog/index.yaml
curl -fsS "$base/plugin/icon.png" | cmp - src/icon.png
helm pull --repo "$base" "$name" --version "$version" --destination dist/check
helm template "$name" "dist/check/$id.tgz" -n cattle-ui-plugin-system > dist/check/uiplugin.yaml
grep -Fq "http://rancher-$name-svc.cattle-ui-plugin-system.svc:8080/plugin/$id.tgz" dist/check/uiplugin.yaml
curl -fsS "$base/plugin/$id.tgz" -o dist/check/bundle.tgz
tar -xOzf dist/check/bundle.tgz "$version/plugin/$id.umd.min.js" | cmp - "dist/catalog/plugin/$id/plugin/$id.umd.min.js"
curl -fsS "$base/plugin/$id/files.txt" | cmp - "dist/catalog/plugin/$id/files.txt"
while read -r file; do
  curl -fsS "$base/$file" | cmp - "dist/catalog/$file"
done < dist/catalog/files.txt
echo 'Catalog smoke test passed.'
