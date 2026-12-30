"""Test Docker Hub synchronization without credentials or network access."""
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

script = Path(__file__).resolve().parents[1] / "scripts/overview.py"
spec = importlib.util.spec_from_file_location("overview", script)
overview = importlib.util.module_from_spec(spec)
spec.loader.exec_module(overview)


@patch.dict(os.environ, {"DOCKERHUB_DESCRIPTION_TOKEN": "description", "DOCKERHUB_TOKEN": "image"})
@patch.object(overview.time, "sleep", return_value=None)
class OverviewTests(unittest.TestCase):
    def test_scoped_login_update_verification_and_noop(self, _):
        current = {}
        methods = []

        def api(method, endpoint, payload=None, bearer=None):
            methods.append(method)
            if method == "POST":
                self.assertEqual(payload["secret"], "description")
                return {"access_token": "temporary"}
            if method == "PATCH":
                self.assertEqual(endpoint, "repositories/mardorz/rancher-monitoring-dashboard/")
                self.assertEqual(bearer, "temporary")
                current.update(payload)
            return current

        with patch.object(overview, "hub", side_effect=api):
            overview.sync()
            overview.sync()
        self.assertEqual(methods, ["GET", "POST", "PATCH", "GET", "GET"])
        self.assertEqual(current["full_description"], Path("docs/dockerhub.md").read_text())
        self.assertLessEqual(len(current["description"]), 100)

    def test_permission_failure_is_reported(self, _):
        denied = HTTPError("https://hub.docker.com/", 403, "denied", {}, None)
        with patch.object(overview, "hub", side_effect=[{}, {"access_token": "temporary"}, denied]):
            with self.assertRaisesRegex(SystemExit, "permissions"):
                overview.sync()

    def test_stale_content_cannot_appear_successful(self, _):
        with patch.object(overview, "hub", return_value={"access_token": "temporary"}):
            with self.assertRaisesRegex(SystemExit, "does not match"):
                overview.sync()


if __name__ == "__main__":
    unittest.main()
