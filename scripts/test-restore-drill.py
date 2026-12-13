#!/usr/bin/env python3
"""Exercise the drill runner without Docker or installation secrets."""

import argparse
import contextlib
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch


RUNNER = runpy.run_path(str(Path(__file__).with_name("restore-drill.py")))
IMAGE = "registry.invalid/test@sha256:" + "a" * 64


class DrillTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.material = self.root / "material"
        self.material.write_bytes(b"synthetic-password")
        self.material.chmod(0o600)
        self.archive = self.root / "backup.nkb"
        self.archive.write_bytes(b"synthetic-archive")
        self.args = [
            "restore-drill.py", "--app-image", IMAGE, "--postgres-image", IMAGE,
            "--archive", str(self.archive), "--password-file", str(self.material),
        ]

    def invoke(self, response):
        with patch("sys.argv", self.args), patch("subprocess.run") as run, contextlib.redirect_stdout(io.StringIO()) as output:
            def fake(command, **kwargs):
                if "--interactive" in command:
                    if isinstance(response, Exception):
                        raise response
                    return subprocess.CompletedProcess(command, 0, json.dumps(response).encode())
                return subprocess.CompletedProcess(command, 0, b"")

            run.side_effect = fake
            with patch("signal.signal"):
                status = RUNNER["main"]()
            self.assertNotIn("synthetic-password", output.getvalue())
            return status, json.loads(output.getvalue()), run.call_args_list

    def test_offline_inputs_and_cleanup(self):
        status, report, calls = self.invoke({"git_ok": True, "database_ok": True, "created_at": int(time.time()) - 3600})
        self.assertEqual(status, 0)
        self.assertEqual(report["status"], "passed")
        self.assertGreaterEqual(report["data_age_seconds"], 3600)
        db, _, app, remove_app, remove_db = [call.args[0] for call in calls]
        self.assertEqual(db[db.index("--network") + 1], "none")
        self.assertEqual(app[app.index("--network") + 1], "container:" + db[db.index("--name") + 1])
        self.assertEqual(remove_app[-1], app[app.index("--name") + 1])
        self.assertEqual(remove_db[-1], db[db.index("--name") + 1])
        for command in [db, app]:
            self.assertIn("--read-only", command)
            self.assertIn("--log-driver=none", command)
            self.assertIn("--pull=never", command)
            self.assertIn("--cap-drop=ALL", command)
            self.assertNotIn("synthetic-password", str(command))
        self.assertEqual(app.count("--mount"), 2)
        self.assertTrue(all(part.endswith(",readonly") for part in app if part.startswith("type=bind,")))

    def test_timeout_or_unsanitized_output_fails_closed(self):
        for response in [subprocess.TimeoutExpired("docker", 1), {"message": "synthetic-password"},
                         ["git_ok", "database_ok", "created_at"]]:
            status, report, calls = self.invoke(response)
            self.assertEqual(status, 1)
            self.assertEqual(report["status"], "failed")
            self.assertFalse(report["database_ok"])
            self.assertIsNone(report["data_age_seconds"])
            for call in calls[-2:]:
                self.assertIn("rm", call.args[0])

    def test_no_start_with_exposed_material_or_unpinned_image(self):
        self.material.chmod(0o644)
        status, _, calls = self.invoke({})
        self.assertEqual(status, 1)
        self.assertEqual(calls, [])
        for value in ["registry.invalid/test:latest", "sha256:abcd", "a" * 64, "--help"]:
            with self.assertRaises(argparse.ArgumentTypeError):
                RUNNER["pinned_image"](value)

    def test_local_image_ids_are_used_directly_without_forwarding_environment_secrets(self):
        app_id, db_id = "sha256:" + "f" * 64, "sha256:" + "e" * 64
        self.args[2], self.args[4] = app_id, db_id
        with patch.dict(os.environ, {"DOCKER_CONTEXT": "remote", "APP_KEY": "unrelated"}):
            status, _, calls = self.invoke({"git_ok": True, "database_ok": True, "created_at": int(time.time())})
        self.assertEqual(status, 0)
        self.assertIn(db_id, calls[0].args[0])
        self.assertIn(app_id, calls[2].args[0])
        for call in calls:
            self.assertNotIn("APP_KEY", call.kwargs["env"])
            self.assertNotIn("DOCKER_CONTEXT", call.kwargs["env"])
            self.assertEqual(call.args[0][1:3], ["--host", "unix:///var/run/docker.sock"])

    def test_recovery_material_cannot_be_a_symlink_or_mounted_as_the_archive(self):
        link = self.root / "link"
        link.symlink_to(self.material)
        for archive, key in [(self.archive, link), (self.material, self.material)]:
            self.args[6], self.args[8] = str(archive), str(key)
            status, _, calls = self.invoke({})
            self.assertEqual(status, 1)
            self.assertEqual(calls, [])

    def test_cleanup_checks_the_exact_name_and_retries_only_if_still_present(self):
        name = "netkeep-drill-" + "a" * 32
        remove = RUNNER["remove_container"]
        for listing, expected_calls in [(b"", 2), (b"fixture-id\n", 3)]:
            with patch("subprocess.run") as run:
                run.side_effect = [subprocess.TimeoutExpired("docker", 60),
                                   subprocess.CompletedProcess([], 0, listing),
                                   subprocess.CompletedProcess([], 0, b"")]
                remove(name)
                self.assertEqual(run.call_count, expected_calls)
                self.assertEqual(run.call_args_list[1].args[0][-1], f"name=^/{name}$")
                if listing:
                    self.assertEqual(run.call_args_list[0], run.call_args_list[2])

    def test_cleanup_reports_failure_if_the_container_remains(self):
        name = "netkeep-drill-" + "a" * 32
        with patch("subprocess.run") as run, contextlib.redirect_stderr(io.StringIO()) as error:
            run.side_effect = [subprocess.CalledProcessError(1, "docker"),
                               subprocess.CompletedProcess([], 0, b"fixture-id\n")] * 2
            with self.assertRaises(subprocess.CalledProcessError):
                RUNNER["remove_container"](name)
            self.assertIn(name, error.getvalue())


if __name__ == "__main__":
    unittest.main()
