"""Keep Docker Hub's short and long descriptions aligned with the repository."""
import json
import os
from pathlib import Path
import time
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
        return json.loads(response.read() or b"{}")


def sync():
    fields = {
        "description": "Monitor Rancher clusters with Prometheus and VictoriaMetrics in one dashboard with kiosk mode.",
        "full_description": Path("docs/dockerhub.md").read_text(encoding="utf-8"),
    }

    def up_to_date():
        current = hub("GET", "namespaces/" + REPO.replace("/", "/repositories/"))
        return all((current.get(k) or "").strip() == v.strip() for k, v in fields.items())

    if up_to_date():
        print("Docker Hub overview already current.")
        return
    token = os.environ.get("DOCKERHUB_DESCRIPTION_TOKEN")
    if not token:
        raise SystemExit("Set the DOCKERHUB_DESCRIPTION_TOKEN repository secret.")
    try:
        auth = hub("POST", "auth/token", {"identifier": "mardorz", "secret": token})
        hub("PATCH", "repositories/" + REPO + "/", fields, auth["access_token"])
    except HTTPError as exc:
        if exc.code in (401, 403):
            raise SystemExit("Docker Hub rejected the description token. Check its repository management permissions.") from None
        raise
    for wait in (1, 3, 6, 12, 24):
        time.sleep(wait)
        if up_to_date():
            print("Updated and verified the public Docker Hub description and overview.")
            return
    raise SystemExit("The public Docker Hub overview does not match the repository.")


if __name__ == "__main__":
    sync()
