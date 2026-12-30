"""Keep Docker Hub's short and long descriptions aligned with the repository."""
import json
import os
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError

API = "https://hub.docker.com/v2/"
REPO = "mardorz/rancher-monitoring-dashboard"


def hub(method, endpoint, payload=None, bearer=None):
    headers = {"Content-Type": "application/json"}
    if bearer:
        headers["Authorization"] = "Bearer " + bearer
    data = json.dumps(payload).encode() if payload else None
    with urlopen(Request(API + endpoint, data, headers, method=method), timeout=25) as response:
        return json.load(response)


fields = {
    "description": "Rancher UI extension for multi-cluster monitoring with Prometheus, VictoriaMetrics and Grafana.",
    "full_description": Path("docs/dockerhub.md").read_text(encoding="utf-8"),
}
current = hub("GET", "namespaces/" + REPO.replace("/", "/repositories/"))
if any((current.get(k) or "").strip() != v.strip() for k, v in fields.items()):
    auth = hub("POST", "auth/token", {"identifier": "mardorz", "secret": os.environ["DOCKERHUB_TOKEN"]})
    try:
        hub("PATCH", "repositories/" + REPO + "/", fields, auth["access_token"])
    except HTTPError as exc:
        if exc.code != 403:
            raise
        print("::warning::Docker Hub denied the metadata update. Sync docs/dockerhub.md "
              "in the Hub editor. Image and Helm publication can continue with the current token.")
    else:
        print("Docker Hub overview updated.")
else:
    print("Docker Hub overview already current.")
