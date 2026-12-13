package main

import (
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func stageRequest(source, destination string) error {
	info, err := os.Lstat(source)
	if err != nil || !info.IsDir() {
		return errors.New("request_directory_invalid")
	}
	root, err := os.OpenRoot(source)
	if err != nil {
		return err
	}
	defer root.Close()
	for name, limit := range map[string]int64{
		"request.json": 65536,
		manifestName:   1048576,
		composeName:    1048576,
		bundleName:     4194304,
	} {
		original, err := root.Lstat(name)
		if err != nil || !original.Mode().IsRegular() {
			return errors.New("request_file_invalid")
		}
		file, err := root.OpenFile(name, os.O_RDONLY|syscall.O_NOFOLLOW|syscall.O_NONBLOCK, 0)
		if err != nil {
			return err
		}
		info, err := file.Stat()
		if err != nil || !os.SameFile(original, info) || info.Size() < 1 || info.Size() > limit {
			file.Close()
			return errors.New("request_file_invalid")
		}
		data, err := io.ReadAll(io.LimitReader(file, limit+1))
		file.Close()
		if err != nil || int64(len(data)) != info.Size() {
			return errors.New("request_file_changed")
		}
		if err := os.WriteFile(filepath.Join(destination, name), data, 0600); err != nil {
			return err
		}
	}
	return nil
}

// The old updater cannot supervise its own removal. A one-off instance of
// the signed service performs the replacement and owns the terminal result.
func (u *updater) startHandover(environment []string, uuid string, signed manifest, previousID string) error {
	if digestFile(u.compose) != strings.TrimPrefix(signed.ComposeSHA256, "sha256:") {
		return errors.New("update_recovery_required")
	}
	if err := command(2*time.Minute, u.installDir, environment, "docker", "compose", "-f", u.compose,
		"run", "--detach", "--rm", "--no-deps", "--pull", "never", "-T",
		"updater", "handover", uuid, signed.Version, signed.ComposeSHA256, previousID); err != nil {
		return errors.New("update_recovery_required")
	}
	return nil
}

func (u *updater) handover(uuid, version, digest, previousID string) error {
	if !uuidPattern.MatchString(uuid) || normalizeVersion(version) == "" || !digestPattern.MatchString(digest) ||
		!containerID.MatchString(previousID) || !filepath.IsAbs(u.installDir) || u.installDir == "/" {
		return errors.New("update_request_invalid")
	}
	if err := u.replaceUpdater(version, digest, previousID); err != nil {
		_ = u.writeStatus(uuid, "recovery_required", "update_recovery_required")
		return err
	}
	return u.writeStatus(uuid, "succeeded", "")
}

func (u *updater) replaceUpdater(version, digest, previousID string) error {
	if requireRegular(u.compose) != nil || digestFile(u.compose) != strings.TrimPrefix(digest, "sha256:") {
		return errors.New("update_compose_digest_invalid")
	}
	oldID, err := u.serviceContainer("updater", nil)
	if err != nil || oldID != previousID {
		return errors.New("update_container_state_invalid")
	}
	ports, err := u.currentPorts()
	if err != nil {
		return err
	}
	environment := composeEnvironment(u.installDir, ports, u.project)
	output, err := commandOutput(30*time.Second, u.installDir, environment, "docker", "compose", "-f", u.compose, "config", "--format", "json")
	var config composeConfig
	if err != nil || len(output) > 4194304 || json.Unmarshal(output, &config) != nil {
		return errors.New("update_compose_invalid")
	}
	if _, err := config.validatedImages(); err != nil {
		return err
	}
	if err := command(4*time.Minute, u.installDir, environment, "docker", "compose", "-f", u.compose, "up",
		"--detach", "--no-deps", "--no-build", "--pull", "never", "--force-recreate", "--wait", "--wait-timeout", "180", "updater"); err != nil {
		return errors.New("update_updater_restart_failed")
	}
	for _, service := range append([]string{"updater", "postgres"}, runtimeServices...) {
		id, err := u.serviceContainer(service, environment)
		if err != nil || (service == "updater" && id == previousID) {
			return errors.New("update_container_state_invalid")
		}
		if err := u.checkService(environment, id, config.Services[service].Image); err != nil {
			return err
		}
	}
	actual, err := u.currentVersion()
	if err != nil || normalizeVersion(actual) != normalizeVersion(version) {
		return errors.New("update_target_mismatch")
	}
	return nil
}

func (u *updater) checkService(environment []string, id, image string) error {
	if !imagePattern.MatchString(image) {
		return errors.New("update_image_untrusted")
	}
	expected, err := commandOutput(30*time.Second, u.installDir, environment, "docker", "image", "inspect", "--format", "{{.Id}}", image)
	expectedID := strings.TrimSpace(string(expected))
	if err != nil || !digestPattern.MatchString(expectedID) {
		return errors.New("update_image_unknown")
	}
	output, err := commandOutput(30*time.Second, u.installDir, environment, "docker", "inspect", "--format",
		"{{.Image}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}", id)
	if err != nil || strings.TrimSpace(string(output)) != expectedID+" running healthy" {
		return errors.New("update_service_unconfirmed")
	}
	return nil
}
