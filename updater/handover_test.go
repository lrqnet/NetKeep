package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const fixtureUUID = "12345678-1234-4123-a123-0123456789ab"

func TestAutomaticUpdateRequiresExplicitRollbackAndNoHostSteps(t *testing.T) {
	req := request{Schema: 1, FromVersion: "1.0.1", ToVersion: "1.0.2", Trigger: "automatic"}
	value := validManifest()
	if err := validateManifest(value, req); err != nil {
		t.Fatal(err)
	}
	value.RollbackSafe = false
	if validateManifest(value, req) == nil {
		t.Fatal("unsafe automatic update accepted")
	}
	req.Trigger = "manual"
	if err := validateManifest(value, req); err != nil {
		t.Fatal("manual update without automatic rollback rejected", err)
	}
	value.RequiresHostSteps = nil
	if validateManifest(value, req) == nil {
		t.Fatal("missing host policy accepted")
	}
}

func TestStageRequestVerifiesAPrivateCopy(t *testing.T) {
	source, staging := t.TempDir(), t.TempDir()
	for _, name := range []string{manifestName, bundleName, composeName, "request.json"} {
		if err := os.WriteFile(filepath.Join(source, name), []byte("original"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	if err := stageRequest(source, staging); err != nil {
		t.Fatal(err)
	}
	candidate := filepath.Join(source, composeName)
	if err := os.WriteFile(candidate, []byte("changed"), 0600); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(staging, composeName))
	if err != nil || string(data) != "original" {
		t.Fatal("staged compose changed")
	}
	if err := os.Remove(candidate); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(manifestName, candidate); err != nil {
		t.Fatal(err)
	}
	if stageRequest(source, t.TempDir()) == nil {
		t.Fatal("link in request accepted")
	}
}

func fixtureConfig() composeConfig {
	images := validManifest().Images
	config := composeConfig{Services: map[string]composeService{}}
	for _, name := range []string{"init", "database-init", "app", "worker", "scheduler", "backup-worker", "notification-worker"} {
		config.Services[name] = composeService{Image: images[0]}
	}
	for _, name := range []string{"oxidized", "sandbox"} {
		config.Services[name] = composeService{Image: images[1]}
	}
	config.Services["updater"] = composeService{
		Image: images[2], NetworkMode: "none",
		Volumes: []composeVolume{{Source: "/var/run/docker.sock", Target: "/var/run/docker.sock", Type: "bind"}},
	}
	config.Services["postgres"] = composeService{Image: images[3]}
	return config
}

func TestComposeRejectsMissingServicesAndWrongImages(t *testing.T) {
	config := fixtureConfig()
	images, err := config.validatedImages()
	if err != nil || !equalStrings(images, validManifest().Images) {
		t.Fatal("invalid baseline", err)
	}
	config.Services["worker"] = config.Services["oxidized"]
	if _, err := config.validatedImages(); err == nil {
		t.Fatal("mismatched worker image accepted")
	}
	config = fixtureConfig()
	delete(config.Services, "backup-worker")
	if _, err := config.validatedImages(); err == nil {
		t.Fatal("missing backup worker accepted")
	}
}

func fixtureUpdater(t *testing.T) *updater {
	t.Helper()
	d := t.TempDir()
	if err := os.Mkdir(filepath.Join(d, "status"), 0700); err != nil {
		t.Fatal(err)
	}
	u := &updater{exchange: d, installDir: d, compose: filepath.Join(d, composeName), project: "test"}
	data, err := json.Marshal(fixtureConfig())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(u.compose, data, 0600); err != nil {
		t.Fatal(err)
	}
	const cli = `#!/bin/sh
set -eu
echo "$*" >> commands
case "$1" in
    ps)
        case "$*" in
            *service=updater*)
                echo 'aaaa1111bbbb True'
                if [ -f replaced ] && [ "$OUTCOME" != unchanged ]; then echo '000000000002 False'; else echo '000000000001 False'; fi
                ;;
            *service=init*|*service=database-init*) case "$*" in *--all*) echo '000000000003 False';; esac ;;
            *service=backup-worker*) echo '000000000004 False';;
            *) echo '000000000005 False';;
        esac ;;
    inspect)
        case "$3" in
            *NetworkSettings*) echo '127.0.0.1 8080';;
            *Config.Env*) if [ "$OUTCOME" = wrong-version ]; then echo 'NETKEEP_VERSION=v1.0.1'; else echo 'NETKEEP_VERSION=v1.0.2'; fi;;
            *Image*)
                if [ "$OUTCOME" = wrong-image ]; then echo "sha256:0000 running healthy"
                elif [ "$OUTCOME" = unhealthy ] && [ "$4" = 000000000004 ]; then echo "$ID running unhealthy"
                else echo "$ID running healthy"; fi;;
            *) echo 'exited  0';;
        esac ;;
    image) echo "$ID";;
    compose)
        case "$4" in
            config) /bin/cat "$3";;
            run) [ "$OUTCOME" != launch-error ];;
            up)
                case "$*" in *--force-recreate*--wait*updater) :;; *) exit 1;; esac
                [ "$OUTCOME" != restart-error ]
                : > replaced ;;
            *) exit 1 ;;
        esac ;;
    *) exit 1 ;;
esac
`
	if err := os.WriteFile(filepath.Join(d, "docker"), []byte(cli), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", d)
	t.Setenv("ID", "sha256:"+strings.Repeat("e", 64))
	t.Setenv("OUTCOME", "ok")
	return u
}

func TestCompletedInitContainerIsVisible(t *testing.T) {
	u := fixtureUpdater(t)
	for _, service := range []string{"init", "database-init"} {
		if err := u.waitService(nil, service, true, time.Second); err != nil {
			t.Fatal(err)
		}
	}
}

func TestHandoverDefersSuccessToTheReplacementSupervisor(t *testing.T) {
	for _, outcome := range []string{"ok", "launch-error", "restart-error", "unchanged", "unhealthy", "wrong-image", "wrong-version", "changed-compose"} {
		t.Run(outcome, func(t *testing.T) {
			u := fixtureUpdater(t)
			t.Setenv("OUTCOME", outcome)
			signed := validManifest()
			signed.ComposeSHA256 = "sha256:" + digestFile(u.compose)
			if err := u.writeStatus(fixtureUUID, "restarting", ""); err != nil {
				t.Fatal(err)
			}
			err := u.startHandover(nil, fixtureUUID, signed, "000000000001")
			if outcome == "launch-error" {
				if safeCode(err) != "update_recovery_required" {
					t.Fatal("wrong launch failure", err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			path := filepath.Join(u.exchange, "status", fixtureUUID+".json")
			var progress status
			if err := decodeStrict(path, 4096, &progress); err != nil || progress.Status != "restarting" {
				t.Fatal("premature success")
			}
			if outcome == "changed-compose" {
				if err := os.WriteFile(u.compose, []byte("changed"), 0600); err != nil {
					t.Fatal(err)
				}
			}
			err = u.handover(fixtureUUID, signed.Version, signed.ComposeSHA256, "000000000001")
			if readErr := decodeStrict(path, 4096, &progress); readErr != nil {
				t.Fatal(readErr)
			}
			if outcome == "ok" {
				if err != nil || progress.Status != "succeeded" {
					t.Fatal("unconfirmed success", err)
				}
			} else if err == nil || progress.Status != "recovery_required" || progress.ErrorCode != "update_recovery_required" {
				t.Fatal("unreported failure", err)
			}
		})
	}
}

func TestUnsafeRollbackLeavesCurrentComposeUntouched(t *testing.T) {
	u := fixtureUpdater(t)
	original := digestFile(u.compose)
	if err := u.recover(fixtureUUID, filepath.Join(u.installDir, "missing"), nil, false); safeCode(err) != "update_recovery_required" {
		t.Fatal(err)
	}
	if digestFile(u.compose) != original {
		t.Fatal("unsafe rollback changed compose")
	}
	if _, err := os.Stat(filepath.Join(u.installDir, "commands")); !os.IsNotExist(err) {
		t.Fatal("unsafe rollback invoked docker")
	}
}
