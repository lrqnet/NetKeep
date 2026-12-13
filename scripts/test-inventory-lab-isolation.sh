#!/usr/bin/env bash
set -Eeuo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"

# Only Compose's local configuration parser runs. All other Docker and HTTP calls are stubs.
python3 - "$root" "$BASH" <<'PY'
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

repo = Path(sys.argv[1])
project = 'netkeep-inventory-lab-test'
parser = shutil.which('docker-compose') or shutil.which('docker')
if not parser:
    raise SystemExit('Docker Compose is required for the offline merge check.')

with tempfile.TemporaryDirectory(prefix='inventory-isolation-') as tmp:
    root = Path(tmp).resolve()
    for directory in ['scripts', 'bin']:
        (root / directory).mkdir()
    for file in ['compose.yaml', 'compose.dev.yaml', 'compose.inventory-lab.yaml',
                 'scripts/inventory-lab.sh', 'scripts/inventory-lab-verify.sh']:
        shutil.copy(repo / file, root / file)
    (root / '.env').write_text('MAIL_USERNAME=installation-fixture\nCOMPOSE_PROFILES=*\n')
    (root / 'compose-parser').symlink_to(parser)
    (root / 'bin/docker').write_text(r'''#!/usr/bin/env bash
set -Eeuo pipefail
[[ -z "${COMPOSE_PROFILES:-}${COMPOSE_FILE:-}${MAIL_PASSWORD:-}${SENDGRID_API_KEY:-}${NETKEEP_LAB_PANOS_API:-}" ]]
[[ "$*" != *fixture-credential* ]]
project=netkeep-inventory-lab-test
if [[ "$1 $2" == 'context inspect' ]]; then
    [[ ! -f config-only ]]
    if [[ "${5:-}" == remote || -f remote-context ]]; then echo ssh://remote.invalid; else echo unix:///test.sock; fi
    exit 0
fi
if [[ "${12:-}" != config ]]; then [[ "${DOCKER_HOST:-}" == unix:///test.sock ]]; fi
case "$1 $2" in
    'container ls') [[ ! -f empty ]] && echo abc123; exit 0 ;;
    'volume ls'|'network ls') echo "${project}_fixture"; exit 0 ;;
    'container inspect'|'volume inspect'|'network inspect')
        [[ "$*" == *io.netkeep.inventory-lab* ]]
        if [[ -f "foreign-$1" ]]; then echo other; else pwd -P; fi
        exit 0 ;;
    'inspect --format') echo healthy; exit 0 ;;
esac
[[ "$1" == compose && "$2" == --env-file && "$3" == /dev/null ]]
[[ "$4" == --project-name && "$5" == "$project" ]]
[[ "${11}" == "$PWD/compose.inventory-lab.yaml" ]]
case "${12}" in
    config)
        [[ $# == 13 && "${13}" == --quiet ]]
        export DOCKER_HOST="unix://$PWD/nonexistent.sock"
        ./compose-parser "${@:2:11}" --format json > merged.json ;;
    ps)
        if [[ "${13}" == --quiet ]]; then echo abc123
        elif [[ -f missing-netbox ]]; then printf '%s\n' app librenms librenms-db
        else printf '%s\n' app netbox librenms librenms-db; fi ;;
    up) [[ "$*" == *--no-build* ]]; echo up >> calls ;;
    exec)
        if [[ "${14}" == netbox && "${15}" == curl ]]; then
            [[ "${13}" == --no-TTY && "${16}" == --disable && "$*" == *http://127.0.0.1:8080/api/* ]]
            [[ "$*" != *Authorization:* ]]
            read -r header
            [[ "$header" == "Authorization: Token $NETKEEP_LAB_NETBOX_V1_TOKEN" ]]
            echo http >> calls
            echo '{"id":1}'
        else
            echo exec >> calls; echo 1
        fi ;;
    down) [[ $# == 12 ]]; echo down >> calls ;;
    *) exit 1 ;;
esac
''')
    if Path(parser).name == 'docker':
        (root / 'compose-parser').unlink()
        (root / 'compose-parser').write_text('#!/bin/sh\nexec "' + parser + '" compose "$@"\n')
        (root / 'compose-parser').chmod(0o700)
    (root / 'bin/curl').write_text('#!/bin/sh\nexit 1\n')
    for executable in (root / 'bin').iterdir():
        executable.chmod(0o700)
    env = {
        'HOME': str(root), 'PATH': str(root / 'bin') + ':' + os.environ['PATH'],
        'NETKEEP_INVENTORY_LAB_PROJECT': project, 'NETKEEP_LAB_NO_BUILD': '1',
        'NETKEEP_LAB_HTTP_PORT': '29180', 'NETKEEP_LAB_HTTPS_PORT': '29543',
        'NETKEEP_LAB_NETBOX_PORT': '29181', 'NETKEEP_LAB_LIBRENMS_PORT': '29182',
        'COMPOSE_PROFILES': '*', 'COMPOSE_FILE': 'missing.yaml', 'COMPOSE_PROJECT_NAME': 'netkeep',
        'NETKEEP_LAB_PANOS_API': 'true', 'NETKEEP_IMAGE': 'fixture-credential:latest',
        'NETKEEP_OXIDIZED_IMAGE': 'fixture-credential:latest', 'SENDGRID_API_KEY': 'fixture-credential',
        'MAIL_PASSWORD': 'fixture-credential', 'NETKEEP_LAB_NETBOX_V1_TOKEN': 'fixture-credential',
    }
    calls = root / 'calls'
    def run(*args, fail=False, **overrides):
        calls.write_text('')
        script = 'inventory-lab-verify.sh' if args[0] == 'verify' else 'inventory-lab.sh'
        result = subprocess.run([sys.argv[2], 'scripts/' + script, *args[1 if args[0] == 'verify' else 0:]],
                                cwd=root, env={**env, **overrides}, capture_output=True, text=True)
        if fail:
            assert result.returncode and not calls.read_text(), args
        elif result.returncode:
            raise RuntimeError((args, result.returncode))

    (root / 'config-only').touch()
    run('config', DOCKER_HOST='tcp://offline.invalid:2376')
    (root / 'config-only').unlink()
    config = json.loads((root / 'merged.json').read_text())
    services = config['services']
    assert config['name'] == project and 'updater' not in services
    assert 'docker.sock' not in str(config) and 'fixture-credential' not in str(config)
    assert 'installation-fixture' not in str(config)
    for kind in ('services', 'networks', 'volumes'):
        for name, resource in config[kind].items():
            assert resource['labels']['io.netkeep.inventory-lab'] == str(root), name
    for name, service in services.items():
        assert all(v['type'] == 'volume' for v in service.get('volumes', [])), name
        if service.get('build') or name == 'database-init':
            role = 'oxidized' if name in ['oxidized', 'sandbox'] else 'app'
            assert service['image'] == f'{project}-{role}:lab' and service['pull_policy'] == 'never', name
    ports = {(p['host_ip'], p['published']) for s in services.values() for p in s.get('ports', [])}
    assert ports == {('127.0.0.1', p) for p in ('29180', '29543', '29181', '29182')}
    assert services['app']['environment']['NETKEEP_LAB_PANOS_API'] == 'false'
    assert services['app']['environment']['MAIL_MAILER'] == 'log'
    credentials = root / '.inventory-lab.env'
    assert credentials.stat().st_mode & 0o077 == 0
    original = credentials.read_text()
    run('up')
    assert calls.read_text().startswith('up\n')
    run('verify', '--skip-start')
    assert calls.read_text().count('http') == 8 and 'up' not in calls.read_text()
    run('down')
    assert calls.read_text() == 'down\n'
    for command in ['up', 'down', 'verify']:
        run(command, fail=True, NETKEEP_INVENTORY_LAB_PROJECT='netkeep')
        run(command, fail=True, DOCKER_HOST='tcp://remote.invalid:2376')
    run('verify', '--skip-start', fail=True, DOCKER_CONTEXT='remote')
    run('verify', '--skip-start', DOCKER_HOST='unix:///test.sock')
    run('verify', fail=True, NETKEEP_LAB_NETBOX_PORT='invalid')
    for failure in ['empty', 'foreign-container', 'foreign-network', 'foreign-volume', 'missing-netbox', 'remote-context']:
        marker = root / failure
        marker.touch()
        run('verify', fail=True, NETKEEP_INVENTORY_LAB_SKIP_START='1')
        if failure.startswith('foreign'):
            run('up', fail=True)
            run('down', fail=True)
        marker.unlink()
    for invalid in ['$(touch executed)', 'MAIL_PASSWORD=fixture-credential', original.splitlines()[0]]:
        credentials.write_text(original + invalid + '\n')
        run('config', fail=True)
        run('verify', '--skip-start', fail=True)
        assert not (root / 'executed').exists()
    credentials.write_text(original)
    for mode in (0o640, 0o620, 0o604, 0o602):
        credentials.chmod(mode)
        run('config', fail=True)
        run('verify', '--skip-start', fail=True)
    credentials.chmod(0o600)
    credentials.unlink()
    credentials.symlink_to(root / '.env')
    run('config', fail=True)
    assert (root / '.env').read_text() == 'MAIL_USERNAME=installation-fixture\nCOMPOSE_PROFILES=*\n'
    print('Inventory lab isolation checks passed without starting containers or contacting APIs.')
PY
