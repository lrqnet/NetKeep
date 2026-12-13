#!/usr/bin/env python3
"""Verify an encrypted backup with a dedicated offline Docker daemon."""

import argparse
import base64
import datetime
import json
import os
from pathlib import Path
import re
import secrets
import signal
import stat
import subprocess
import sys
import time


def pinned_image(value):
    if not re.fullmatch(r"(?:[a-zA-Z0-9][a-zA-Z0-9.:/_-]*@)?sha256:[0-9a-f]{64}", value):
        raise argparse.ArgumentTypeError("Use a full local sha256 image ID or a digest-pinned name.")
    return value


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--app-image", required=True, type=pinned_image)
    parser.add_argument("--postgres-image", required=True, type=pinned_image)
    parser.add_argument("--archive", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--password-file", type=Path)
    mode.add_argument("--identity", type=Path)
    return parser.parse_args()


def docker(*args, payload=b"", env=None, timeout=60):
    # Only the temporary PostgreSQL password may accompany the local Docker client.
    environment = {key: os.environ[key] for key in ("HOME", "PATH") if key in os.environ}
    environment.update(env or {})
    return subprocess.run(
        ["docker", "--host", "unix:///var/run/docker.sock", *args],
        env=environment,
        input=payload,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        timeout=timeout,
        check=True,
    ).stdout


def readonly(source, target):
    path = source.resolve(strict=True)
    if not path.is_file() or any(char in str(path) for char in ',\r\n"'):
        raise ValueError("Invalid source path.")
    return f"type=bind,source={path},target={target},readonly"


def remove_container(name):
    for attempt in range(2):
        try:
            docker("rm", "--force", "--volumes", name)
            return
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            # The daemon can finish removing the container after the CLI times out.
            if not docker("ps", "-aq", "--filter", f"name=^/{name}$").strip():
                return
            if attempt:
                print(f"Check disposable container {name} on the local daemon.", file=sys.stderr)
                raise


def run(options):
    mode = "identity" if options.identity else "password"
    key = options.identity or options.password_file
    # Check the opened file rather than following a replacement after a path check.
    with os.fdopen(os.open(key, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        metadata = os.fstat(stream.fileno())
        if not stat.S_ISREG(metadata.st_mode) or metadata.st_mode & 0o077:
            raise ValueError("Recovery material must be private.")
        if os.path.samestat(metadata, options.archive.stat()):
            raise ValueError("The archive and recovery material must be separate files.")
        material = stream.read(65537)
    if not 1 <= len(material) <= 65536:
        raise ValueError("Invalid recovery material.")
    admin = secrets.token_hex(32)
    request = json.dumps({
        "mode": mode, "material": base64.b64encode(material).decode(), "admin": admin,
    }).encode()
    archive = readonly(options.archive, "/var/lib/netkeep/backups/input")
    script = readonly(Path(__file__).with_suffix(".php"), "/drill.php")
    name = "netkeep-drill-" + secrets.token_hex(16)
    database = name + "-db"
    base = [
        "run", "--pull=never", "--read-only", "--cap-drop=ALL",
        "--security-opt=no-new-privileges", "--pids-limit=128", "--cpus=2",
        "--memory=4g", "--memory-swap=4g", "--ulimit=core=0",
        "--log-driver=none", "--no-healthcheck",
    ]
    try:
        docker(
            *base, "--detach", "--name", database, "--network", "none", "--user", "999:999",
            "--tmpfs", "/var/lib/postgresql:rw,nodev,nosuid,noexec,size=3g,uid=999,gid=999,mode=0700",
            "--tmpfs", "/var/run/postgresql:rw,nodev,nosuid,noexec,size=16m,uid=999,gid=999,mode=0700",
            "--tmpfs", "/tmp:rw,nodev,nosuid,noexec,size=16m",
            "--env", "POSTGRES_PASSWORD", "--env", "POSTGRES_USER=netkeep_drill_admin",
            "--env", "POSTGRES_DB=netkeep_drill", "--env", "POSTGRES_HOST_AUTH_METHOD=scram-sha-256",
            options.postgres_image, "postgres", "-c", "listen_addresses=127.0.0.1",
            env={"POSTGRES_PASSWORD": admin},
        )
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            try:
                docker("exec", database, "pg_isready", "-h", "127.0.0.1", "-U", "netkeep_drill_admin",
                       "-d", "netkeep_drill", timeout=5)
                break
            except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
                time.sleep(1)
        else:
            raise TimeoutError("Database unavailable.")
        data = docker(
            *base, "--interactive", "--name", name, "--network", "container:" + database,
            "--user", "20000:20000", "--entrypoint", "php",
            "--tmpfs", "/tmp:rw,nodev,nosuid,noexec,size=3g,uid=20000,gid=20000,mode=0700",
            "--tmpfs", "/app/bootstrap/cache:rw,nodev,nosuid,noexec,size=16m,uid=20000,gid=20000,mode=0700",
            "--tmpfs", "/app/storage:rw,nodev,nosuid,noexec,size=16m,uid=20000,gid=20000,mode=0700",
            "--mount", archive, "--mount", script, "--env", "NETKEEP_DISPOSABLE_DRILL=1",
            "--env", "APP_ENV=drill", "--env", "LOG_CHANNEL=null", "--env", "CACHE_STORE=array",
            "--env", "SESSION_DRIVER=array", "--env", "QUEUE_CONNECTION=null", "--env", "MAIL_MAILER=array",
            options.app_image, "-d", "display_errors=0", "-d", "log_errors=0", "-d", "memory_limit=512M",
            "/drill.php", payload=request, timeout=7200,
        )
        result = json.loads(data)
        if not isinstance(result, dict) or set(result) != {"git_ok", "database_ok", "created_at"}:
            raise ValueError("Invalid report.")
        return result
    finally:
        # Always target these random names, even when the Docker client timed out.
        try:
            remove_container(name)
        finally:
            remove_container(database)


def interrupt(*_):
    raise InterruptedError()


def main():
    options = arguments()
    signal.signal(signal.SIGTERM, interrupt)
    start = time.monotonic()
    try:
        result = run(options)
    except (Exception, KeyboardInterrupt):
        result = {}
    now = int(time.time())
    created = result.get("created_at")
    age = now - created if type(created) is int and 0 < created <= now else None
    git_ok = result.get("git_ok") is True
    database_ok = result.get("database_ok") is True
    passed = git_ok and database_ok and age is not None
    print(json.dumps({
        "status": "passed" if passed else "failed",
        "checked_at": datetime.datetime.fromtimestamp(now, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "git_ok": git_ok,
        "database_ok": database_ok,
        "duration_seconds": round(time.monotonic() - start),
        "data_age_seconds": age,
    }))
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
