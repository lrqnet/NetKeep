#!/usr/bin/env bash
set -Eeuo pipefail
set +x
umask 077

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
cd "$root"
project="${NETKEEP_INVENTORY_LAB_PROJECT:-netkeep-inventory-lab}"
env_file="$root/.inventory-lab.env"
compose=(
    docker compose --env-file /dev/null
    --project-name "$project"
    --file "$root/compose.yaml"
    --file "$root/compose.dev.yaml"
    --file "$root/compose.inventory-lab.yaml"
)

lab_error() {
    printf 'Inventory lab: %s\n' "$1" >&2
    exit 1
}

lab_environment() {
    local variable port
    [[ "$project" =~ ^netkeep-inventory-lab(-[a-z0-9][a-z0-9_-]*)?$ && ${#project} -le 63 ]] ||
        lab_error 'use netkeep-inventory-lab or netkeep-inventory-lab-<suffix>.'

    # Compose must never inherit installation credentials, profiles, or image overrides.
    while IFS= read -r variable; do
        case "$variable" in
            PATH|HOME|PWD|TERM|NETKEEP_LAB_HTTP_PORT|NETKEEP_LAB_HTTPS_PORT|NETKEEP_LAB_NETBOX_PORT|NETKEEP_LAB_LIBRENMS_PORT) ;;
            *) export -n "$variable" ;;
        esac
    done < <(compgen -e)
    for port in "${NETKEEP_LAB_HTTP_PORT:-28180}" "${NETKEEP_LAB_HTTPS_PORT:-28543}" \
        "${NETKEEP_LAB_NETBOX_PORT:-28181}" "${NETKEEP_LAB_LIBRENMS_PORT:-28182}"; do
        [[ "$port" =~ ^[1-9][0-9]{0,4}$ && "$port" -le 65535 ]] || lab_error 'invalid loopback port.'
    done
    export NETKEEP_IMAGE="$project-app:lab" NETKEEP_OXIDIZED_IMAGE="$project-oxidized:lab"
    export NETKEEP_BIND_IP=127.0.0.1 NETKEEP_HTTP_PORT="${NETKEEP_LAB_HTTP_PORT:-28180}" NETKEEP_HTTPS_PORT="${NETKEEP_LAB_HTTPS_PORT:-28543}"
    export COMPOSE_DISABLE_ENV_FILE=1
}

lab_credentials() {
    local mode="$1" key line value size
    local keys=(
        NETKEEP_LAB_NETBOX_DATABASE_PASSWORD NETKEEP_LAB_NETBOX_REDIS_PASSWORD
        NETKEEP_LAB_NETBOX_SECRET_KEY NETKEEP_LAB_NETBOX_SUPERUSER_PASSWORD
        NETKEEP_LAB_LIBRENMS_DATABASE_PASSWORD NETKEEP_LAB_LIBRENMS_ROOT_PASSWORD
        NETKEEP_LAB_NETBOX_V1_TOKEN NETKEEP_LAB_NETBOX_TOKEN_PEPPER
        NETKEEP_LAB_LIBRENMS_USER_PASSWORD NETKEEP_LAB_LIBRENMS_TOKEN
    )
    local known=" ${keys[*]} " seen=' '
    if [[ ! -e "$env_file" && ! -L "$env_file" ]]; then
        [[ "$mode" == create ]] || lab_error 'missing lab credentials.'
        (set -C; : > "$env_file")
    fi
    [[ ! -L "$env_file" && -f "$env_file" && -O "$env_file" ]] || lab_error 'invalid lab credential file.'
    [[ -z "$(find "$env_file" ! -perm 0600 ! -perm 0400)" ]] || lab_error 'lab credential file must be private.'

    # Treat the generated file as data, including when upgrading a previous lab.
    while IFS= read -r line || [[ -n "$line" ]]; do
        [[ -n "$line" && "$line" != \#* ]] || continue
        [[ "$line" =~ ^([A-Z0-9_]+)=([A-Za-z0-9._-]{16,128})$ ]] || lab_error 'invalid lab credential entry.'
        key="${BASH_REMATCH[1]}"
        value="${BASH_REMATCH[2]}"
        [[ "$known" == *" $key "* && "$seen" != *" $key "* ]] || lab_error 'unknown or duplicate lab credential.'
        seen+="$key "
        export "$key=$value"
    done < "$env_file"
    for key in "${keys[@]}"; do
        [[ "$seen" != *" $key "* ]] || continue
        [[ "$mode" == create ]] || lab_error 'incomplete lab credentials.'
        case "$key" in
            NETKEEP_LAB_NETBOX_SECRET_KEY|NETKEEP_LAB_NETBOX_TOKEN_PEPPER) size=32 ;;
            NETKEEP_LAB_NETBOX_V1_TOKEN|NETKEEP_LAB_LIBRENMS_USER_PASSWORD) size=20 ;;
            NETKEEP_LAB_LIBRENMS_TOKEN) size=16 ;;
            *) size=24 ;;
        esac
        value="$(openssl rand -hex "$size")"
        printf '%s=%s\n' "$key" "$value" >> "$env_file"
        export "$key=$value"
    done
}

lab_local_docker() {
    local endpoint
    if [[ -n "${DOCKER_CONTEXT:-}" ]]; then
        [[ "$DOCKER_CONTEXT" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || lab_error 'invalid Docker context.'
        endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}' "$DOCKER_CONTEXT")"
    elif [[ -n "${DOCKER_HOST:-}" ]]; then
        endpoint="$DOCKER_HOST"
    else
        endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
    fi
    [[ "$endpoint" == unix:///* && "$endpoint" != *$'\n'* ]] || lab_error 'a local Docker Unix socket is required.'
    # Pin all subsequent calls to the inspected endpoint.
    unset DOCKER_CONTEXT
    export DOCKER_HOST="$endpoint"
}

lab_ownership() {
    local kind names name template owners owner
    local -a selected
    lab_local_docker
    for kind in container volume network; do
        selected=()
        if [[ "$kind" == container ]]; then
            names="$(docker container ls --all --quiet --filter "label=com.docker.compose.project=$project")"
            template='{{index .Config.Labels "io.netkeep.inventory-lab"}}'
        else
            names="$(docker "$kind" ls --filter "name=$project" --format '{{.Name}}')"
            template='{{index .Labels "io.netkeep.inventory-lab"}}'
        fi
        while IFS= read -r name; do
            [[ -n "$name" ]] || continue
            if [[ "$kind" == container || "$name" == "${project}_"* ]]; then
                selected+=("$name")
            fi
        done <<< "$names"
        if (( ${#selected[@]} )); then
            owners="$(docker "$kind" inspect --format "$template" "${selected[@]}")"
            while IFS= read -r owner; do
                [[ "$owner" == "$root" ]] || lab_error "refusing an unrelated $kind."
            done <<< "$owners"
        elif [[ "$kind" == container && "$1" == verify ]]; then
            lab_error 'no inventory lab containers found.'
        fi
    done
}

wait_for_healthy() {
    local service="$1"
    local container
    local state

    for _ in $(seq 1 90); do
        container="$("${compose[@]}" ps --quiet "$service")"
        state="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container" 2>/dev/null || true)"

        if [[ "$state" == healthy ]]; then
            return 0
        fi

        if [[ "$state" == unhealthy || "$state" == exited ]]; then
            return 1
        fi

        sleep 5
    done

    return 1
}

provision_netbox_token() {
    "${compose[@]}" exec --no-TTY netbox \
        /opt/netbox/venv/bin/python /opt/netbox/netbox/manage.py shell -c \
        "from os import environ; from users.choices import TokenVersionChoices; from users.models import Token, User; user = User.objects.get(username='netkeep-lab'); value = environ['NETKEEP_LAB_API_TOKEN']; token = Token.objects.filter(user=user, description='NetKeep lab').first() or Token(user=user, description='NetKeep lab', version=TokenVersionChoices.V1, token=value); token.version = TokenVersionChoices.V1; token.plaintext = value; token.key = token.pepper_id = token.hmac_digest = None; token.save()" \
        >/dev/null
}

provision_librenms_token() {
    "${compose[@]}" exec --no-TTY \
        -e NETKEEP_LAB_LIBRENMS_USER_PASSWORD \
        librenms sh -lc 'cd /opt/librenms && ./lnms user:add netkeep-lab --password="$NETKEEP_LAB_LIBRENMS_USER_PASSWORD" --role=admin --email=netkeep-lab@example.test --full-name="NetKeep Lab" --quiet || true' \
        >/dev/null
    "${compose[@]}" exec --no-TTY \
        -e NETKEEP_LAB_LIBRENMS_TOKEN \
        librenms php /opt/librenms/artisan tinker --execute='$user = \App\Models\User::query()->where("username", "netkeep-lab")->firstOrFail(); $token = \App\Models\ApiToken::query()->where("user_id", $user->user_id)->where("description", "NetKeep lab")->first() ?? new \App\Models\ApiToken; $token->user_id = $user->user_id; $token->description = "NetKeep lab"; $token->token_hash = getenv("NETKEEP_LAB_LIBRENMS_TOKEN"); $token->disabled = false; $token->save();' \
        >/dev/null
    "${compose[@]}" exec --no-TTY --user librenms librenms php /opt/librenms/artisan tinker --execute='\LibreNMS\Util\EnvHelper::writeEnv([], ["INSTALL"], base_path(".env"));' >/dev/null
    "${compose[@]}" exec --no-TTY --user librenms librenms php /opt/librenms/artisan config:clear >/dev/null
}

lab_up() {
    local build=--build
    if [[ "${NETKEEP_LAB_NO_BUILD:-0}" == 1 ]]; then
        build=--no-build
    fi
    "${compose[@]}" up --detach "$build" --quiet-build
    wait_for_healthy app
    wait_for_healthy netbox
    provision_netbox_token
    wait_for_healthy librenms
    provision_librenms_token
}

# The verifier uses the same Compose invocation and credential parser.
if [[ "${BASH_SOURCE[0]}" != "$0" ]]; then
    return
fi

lab_environment
case "${1:-up}" in
    up)
        lab_ownership up
        lab_credentials create
        lab_up
        ;;
    down|logs)
        lab_ownership "$1"
        lab_credentials existing
        if [[ "$1" == down ]]; then
            "${compose[@]}" down
        else
            "${compose[@]}" logs --follow --tail 200
        fi
        ;;
    config)
        lab_credentials create
        "${compose[@]}" config --quiet
        ;;
    *)
        printf '%s\n' 'Usage: scripts/inventory-lab.sh [up|down|logs|config]' >&2
        exit 64
        ;;
esac
