#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
test -f dist/catalog/index.yaml
cp server/main.go dist/main.go
for platform in amd64 arm64; do
  CGO_ENABLED=0 GOOS=linux GOARCH="$platform" go build -buildvcs=false -trimpath -ldflags="-s -w" -o "dist/catalog-$platform" dist/main.go
done
