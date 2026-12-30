"""Build the static Helm repository from checksummed GitHub release assets."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile

import yaml

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
SITE = DIST / "pages"
BASE = "https://mardorz.github.io/rancher-monitoring-dashboard"
ICON = BASE + "/icon.png"
REPO = "MardorZ/rancher-monitoring-dashboard"
CHART = "monitoring-dashboard"
VERSION = re.compile(r"[0-9]+\.[0-9]+\.[0-9]+")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def release_files(folder, version):
    """Treat release archives as data. Do not execute or extract arbitrary members."""
    checksums = {}
    for line in (folder / "SHA256SUMS").read_text().splitlines():
        checksum, name = line.split(maxsplit=1)
        checksums[name.removeprefix("./")] = checksum
    chart = folder / f"{CHART}-{version}.tgz"
    plugin = folder / f"ui-plugin-{version}.tgz"
    for path in (chart, plugin):
        require(digest(path) == checksums.get(path.name), f"Invalid checksum for {path.name}")
    return chart, plugin


def released(folder):
    tags = subprocess.check_output([
        "gh", "api", "--paginate", f"repos/{REPO}/releases?per_page=100",
        "--jq", ".[] | select(.draft == false and .prerelease == false) | .tag_name"
    ], text=True).splitlines()
    result = {}
    for tag in tags:
        if not tag.startswith("v") or not VERSION.fullmatch(tag[1:]):
            continue
        version = tag[1:]
        dest = folder / version
        dest.mkdir()
        subprocess.run(["gh", "release", "download", tag, "-R", REPO, "--dir", str(dest),
                        "-p", "SHA256SUMS", "-p", f"{CHART}-{version}.tgz",
                        "-p", f"ui-plugin-{version}.tgz"], check=True)
        result[version] = release_files(dest, version)
    return result


def files(archive, prefix):
    content = {}
    with tarfile.open(archive, "r:gz") as tgz:
        for member in tgz:
            parts = member.name.split("/")
            require(parts[0] == prefix and all(p not in ("", ".", "..") for p in parts),
                    "Invalid archive path")
            if member.isdir():
                continue
            require(member.isfile() and len(parts) > 1 and member.size < 25_000_000,
                    "Unexpected member type or size")
            name = "/".join(parts[1:])
            require(name not in content, "Duplicate file in archive")
            content[name] = tgz.extractfile(member).read()
    return content


def package(source, target, version):
    """Keep package bytes stable across Pages builds for the same version."""
    content = files(source, CHART)
    catalog = f"http://rancher-{CHART}-svc.cattle-ui-plugin-system.svc:8080/plugin/"
    old = f"{catalog}{CHART}-{version}"
    new = f"{BASE}/extensions/{CHART}/{version}"
    values = content["values.yaml"].decode()
    require(values.count(old) == 2, "Both catalog endpoints must be present")
    content["values.yaml"] = values.replace(old, new).encode()
    if version not in ("1.0.1", "1.1.0"):
        meta = content["Chart.yaml"].decode()
        require(yaml.safe_load(meta)["icon"] == catalog + "icon.png", "Invalid catalog icon URL")
        content["Chart.yaml"] = meta.replace(catalog + "icon.png", ICON).encode()
    with target.open("wb") as stream, gzip.GzipFile(
        filename="", fileobj=stream, mode="wb", mtime=0
    ) as zipped, tarfile.open(fileobj=zipped, mode="w") as tgz:
        for name, data in sorted(content.items()):
            info = tarfile.TarInfo(f"{CHART}/{name}")
            info.size = len(data)
            info.mode = 0o644
            tgz.addfile(info, io.BytesIO(data))
    rendered = subprocess.check_output([
        "helm", "template", CHART, str(target), "-n", "cattle-ui-plugin-system"
    ], text=True)
    for expected in ["kind: UIPlugin", f'endpoint: "{new}"', f'compressedEndpoint: "{new}.tgz"',
                     f'version: "{version}"', "noAuth: false"]:
        require(expected in rendered, f"Missing {expected} in {target}")
    require(".svc:" not in rendered, "Found a private endpoint in the public chart")


def publish_version(version, chart, bundle):
    assets = files(bundle, version)
    expected = {f"plugin/{CHART}-{version}.umd.min.js", "plugin/package.json"}
    require(set(assets) == expected | {"files.txt"}, "Unexpected extension assets")
    require(set(assets["files.txt"].decode().splitlines()) == expected, "Invalid files.txt")
    metadata = json.loads(assets["plugin/package.json"])
    require(metadata["name"] == CHART and metadata["version"] == version, "Mismatched plugin")
    path = SITE / "extensions" / CHART
    (path / version / "plugin").mkdir(parents=True)
    for name, data in assets.items():
        (path / version / name).write_bytes(data)
    copied = shutil.copyfile(bundle, path / f"{version}.tgz")
    require(digest(copied) == digest(bundle), "Published plugin differs from its source archive")
    package(chart, SITE / "charts" / chart.name, version)


def build(versions):
    metadata = json.loads((ROOT / "src/plugin.json").read_text())
    current = metadata["version"]
    require(current in versions, f"Missing current version {current}")
    if SITE.exists():
        shutil.rmtree(SITE)
    charts = SITE / "charts"
    charts.mkdir(parents=True)
    ordered = sorted(versions, key=lambda v: tuple(map(int, v.split("."))), reverse=True)
    for version in ordered:
        require(VERSION.fullmatch(version), "Invalid release version")
        publish_version(version, *versions[version])
    subprocess.run(["helm", "repo", "index", str(charts), "--url", BASE + "/charts"], check=True)
    generated = charts / "index.yaml"
    index = yaml.safe_load(generated.read_text())
    entries = index["entries"][CHART]
    require([entry["version"] for entry in entries] == ordered, "Unexpected chart versions")
    for entry in entries:
        version = entry["version"]
        chart = charts / f"{CHART}-{version}.tgz"
        require(entry["urls"] == [f"{BASE}/charts/{chart.name}"] and digest(chart) == entry["digest"],
                "Incomplete index")
        require(entry["annotations"]["catalog.cattle.io/ui-component"] == "plugins",
                "Missing extension annotations")
        if version in ("1.0.1", "1.1.0"):
            # Fix the catalog listing only. Retain the original archives and their digests.
            entry.update(icon=ICON, description=metadata["description"])
        require(entry.get("icon") == ICON, "Missing public chart icon")
    (SITE / "index.yaml").write_text(yaml.safe_dump(index, sort_keys=False, allow_unicode=True))
    generated.unlink()
    home = (ROOT / "pages/index.html").read_text()
    (SITE / "index.html").write_text(home.replace("@BASE@", BASE + "/").replace("@VERSION@", ordered[0]))
    shutil.copyfile(ROOT / "docs/dashboard.png", SITE / "dashboard.png")
    shutil.copyfile(ROOT / "src/icon.svg", SITE / "icon.svg")
    shutil.copyfile(ROOT / "src/icon.png", SITE / "icon.png")
    print("Validated Helm repository for", ", ".join(ordered))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--local", action="store_true", help="Use the local catalog instead of GitHub")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        if args.local:
            version = json.loads((ROOT / "src/plugin.json").read_text())["version"]
            root = DIST / "catalog/plugin"
            archive = f"{CHART}-{version}.tgz"
            build({version: (root / CHART / archive, root / archive)})
        else:
            build(released(Path(tmp)))
