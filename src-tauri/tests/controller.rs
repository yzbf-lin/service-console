use std::{
    collections::BTreeMap,
    fs,
    net::{IpAddr, Ipv4Addr},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use reqwest::StatusCode;
use serde_json::{Value, json};
use service_console::{
    manager::ServiceManager,
    models::{ServiceDefinition, ServiceState},
    preferences::UiPreferencesStore,
    server::{start_controller, start_controller_with_update_exit},
};
use tempfile::tempdir;
use tokio_tungstenite::{connect_async, tungstenite::Message};

#[tokio::test]
async fn authenticated_controller_runs_a_service_and_persists_logs() {
    let directory = tempdir().unwrap();
    let static_dir = directory.path().join("static");
    fs::create_dir_all(&static_dir).unwrap();
    fs::write(
        static_dir.join("index.html"),
        "<html>__SERVICE_CONSOLE_THEME__</html>",
    )
    .unwrap();

    let manager = ServiceManager::new(directory.path()).unwrap();
    let controller = start_controller(
        manager.clone(),
        IpAddr::V4(Ipv4Addr::LOCALHOST),
        0,
        Some("test-token".into()),
        static_dir,
    )
    .await
    .unwrap();
    let client = reqwest::Client::new();
    let base = controller.base_url();

    let denied = client
        .get(format!("{base}api/health"))
        .send()
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::UNAUTHORIZED);

    let lowercase_scheme = client
        .get(format!("{base}api/health"))
        .header("authorization", "bearer test-token")
        .send()
        .await
        .unwrap();
    assert_eq!(lowercase_scheme.status(), StatusCode::OK);

    let health: Value = client
        .get(format!("{base}api/health"))
        .bearer_auth("test-token")
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(health, json!({"status": "ok"}));

    let command = if cfg!(windows) {
        "echo rust-controller-ok"
    } else {
        "printf 'rust-controller-ok\\n'"
    };
    let created: Value = client
        .post(format!("{base}api/services"))
        .bearer_auth("test-token")
        .json(&json!({
            "name": "echo",
            "command": command,
            "cwd": directory.path(),
            "env": {},
            "auto_start": false,
            "stop_timeout": 1
        }))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(created["service"]["state"], "STOPPED");

    client
        .post(format!("{base}api/services/echo/start"))
        .bearer_auth("test-token")
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();

    let mut found = false;
    for _ in 0..40 {
        let logs: Value = client
            .get(format!("{base}api/services/echo/logs?tail=10"))
            .bearer_auth("test-token")
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        if logs["logs"].as_array().is_some_and(|entries| {
            entries
                .iter()
                .any(|entry| entry["message"] == "rust-controller-ok")
        }) {
            found = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    assert!(found, "expected service output in the persisted log stream");

    manager.shutdown().await;
    controller.shutdown().await;
}

#[tokio::test]
async fn core_http_contract_enforces_statuses_validation_and_theme_persistence() {
    let directory = tempdir().unwrap();
    let static_dir = directory.path().join("static");
    fs::create_dir_all(&static_dir).unwrap();
    fs::write(
        static_dir.join("index.html"),
        r#"<html data-theme-preference="system">__SERVICE_CONSOLE_THEME__</html>"#,
    )
    .unwrap();
    let manager = ServiceManager::new(directory.path()).unwrap();
    let controller = start_controller(
        manager.clone(),
        IpAddr::V4(Ipv4Addr::LOCALHOST),
        0,
        Some("contract-token".into()),
        static_dir,
    )
    .await
    .unwrap();
    let client = reqwest::Client::new();
    let base = controller.base_url();

    let created = client
        .post(format!("{base}api/services"))
        .bearer_auth("contract-token")
        .json(&json!({
            "name": "contract",
            "command": "echo contract",
            "cwd": directory.path()
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(created.status(), StatusCode::CREATED);
    let created: Value = created.json().await.unwrap();
    assert_eq!(created["service"]["name"], "contract");
    assert!(created["service"]["group"].is_null());
    assert_eq!(created["service"]["state"], "STOPPED");
    assert!(created["service"]["pid"].is_null());

    let group = client
        .post(format!("{base}api/service-groups"))
        .bearer_auth("contract-token")
        .json(&json!({"name": "contract-group"}))
        .send()
        .await
        .unwrap();
    assert_eq!(group.status(), StatusCode::CREATED);
    assert_eq!(
        group.json::<Value>().await.unwrap(),
        json!({"group": "contract-group"})
    );

    let groups: Value = client
        .get(format!("{base}api/service-groups"))
        .bearer_auth("contract-token")
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(groups, json!({"groups": ["contract-group"]}));

    let assigned: Value = client
        .put(format!("{base}api/services/contract/group"))
        .bearer_auth("contract-token")
        .json(&json!({"group": "contract-group"}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(assigned["service"]["group"], "contract-group");

    let deleted_group: Value = client
        .delete(format!("{base}api/service-groups/contract-group"))
        .bearer_auth("contract-token")
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(deleted_group["services"][0]["name"], "contract");
    assert!(deleted_group["services"][0]["group"].is_null());

    let duplicate = client
        .post(format!("{base}api/services"))
        .bearer_auth("contract-token")
        .json(&json!({
            "name": "contract",
            "command": "echo contract",
            "cwd": directory.path()
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(duplicate.status(), StatusCode::CONFLICT);
    assert!(duplicate.json::<Value>().await.unwrap()["detail"].is_string());

    let mut theme_changes = controller.subscribe_theme();
    assert_eq!(theme_changes.borrow_and_update().as_str(), "system");
    let unauthorized_theme = client
        .put(format!("{base}api/ui-preferences"))
        .json(&json!({"theme": "light"}))
        .send()
        .await
        .unwrap();
    assert_eq!(unauthorized_theme.status(), StatusCode::UNAUTHORIZED);
    assert!(!theme_changes.has_changed().unwrap());

    let invalid_theme = client
        .put(format!("{base}api/ui-preferences"))
        .bearer_auth("contract-token")
        .json(&json!({"theme": "sepia"}))
        .send()
        .await
        .unwrap();
    assert_eq!(invalid_theme.status(), StatusCode::BAD_REQUEST);
    assert!(!theme_changes.has_changed().unwrap());

    let theme = client
        .put(format!("{base}api/ui-preferences"))
        .bearer_auth("contract-token")
        .json(&json!({"theme": "dark"}))
        .send()
        .await
        .unwrap();
    assert_eq!(theme.status(), StatusCode::OK);
    tokio::time::timeout(Duration::from_secs(1), theme_changes.changed())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(theme_changes.borrow_and_update().as_str(), "dark");
    assert_eq!(controller.subscribe_theme().borrow().as_str(), "dark");
    let index_response = client.get(&base).send().await.unwrap();
    assert_eq!(
        index_response
            .headers()
            .get("cache-control")
            .and_then(|value| value.to_str().ok()),
        Some("no-store")
    );
    let index = index_response.text().await.unwrap();
    assert!(index.contains("data-theme-preference=\"dark\""));

    let removed_ports = client
        .get(format!("{base}api/ports"))
        .bearer_auth("contract-token")
        .send()
        .await
        .unwrap();
    assert_eq!(removed_ports.status(), StatusCode::NOT_FOUND);

    let removed_processes = client
        .get(format!("{base}api/processes"))
        .bearer_auth("contract-token")
        .send()
        .await
        .unwrap();
    assert_eq!(removed_processes.status(), StatusCode::NOT_FOUND);

    let ui_prefs: Value = client
        .get(format!("{base}api/ui-preferences"))
        .bearer_auth("contract-token")
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(ui_prefs["theme"], "dark");
    assert_eq!(ui_prefs["jenkins_enabled"], true);

    let toggled_jenkins: Value = client
        .put(format!("{base}api/ui-preferences"))
        .bearer_auth("contract-token")
        .json(&json!({"jenkins_enabled": false}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(toggled_jenkins["jenkins_enabled"], false);
    assert_eq!(toggled_jenkins["island"]["jenkins_enabled"], false);

    let empty_logs: Value = client
        .get(format!("{base}api/services/contract/logs?tail=0"))
        .bearer_auth("contract-token")
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(empty_logs, json!({"service": "contract", "logs": []}));

    let deleted: Value = client
        .delete(format!("{base}api/services/contract"))
        .bearer_auth("contract-token")
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(deleted, json!({"deleted": "contract"}));

    manager.shutdown().await;
    controller.shutdown().await;
}

#[tokio::test]
async fn websocket_contract_closes_invalid_tokens_and_reports_invalid_commands() {
    use futures_util::{SinkExt, StreamExt};

    let directory = tempdir().unwrap();
    let static_dir = directory.path().join("static");
    fs::create_dir_all(&static_dir).unwrap();
    fs::write(static_dir.join("index.html"), "<html></html>").unwrap();
    let manager = ServiceManager::new(directory.path()).unwrap();
    manager
        .add_service(definition("socket", "echo socket", directory.path()))
        .await
        .unwrap();
    let controller = start_controller(
        manager.clone(),
        IpAddr::V4(Ipv4Addr::LOCALHOST),
        0,
        Some("socket-token".into()),
        static_dir,
    )
    .await
    .unwrap();
    let address = controller.address;

    let (mut denied, _) = connect_async(format!("ws://{address}/ws/events?token=wrong-token"))
        .await
        .unwrap();
    let closed = denied.next().await.unwrap().unwrap();
    let Message::Close(Some(frame)) = closed else {
        panic!("expected a policy close frame, got {closed:?}");
    };
    assert_eq!(u16::from(frame.code), 1008);

    let (mut socket, _) = connect_async(format!("ws://{address}/ws/events?token=socket-token"))
        .await
        .unwrap();
    let initial: Value =
        serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(initial["type"], "status");
    assert_eq!(initial["service"], "socket");

    socket.send(Message::Text("[]".into())).await.unwrap();
    let invalid: Value =
        serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(invalid["type"], "command_result");
    assert_eq!(invalid["ok"], false);
    assert_eq!(invalid["error"], "Command must be a JSON object");

    socket
        .send(Message::Text(
            r#"{"id":7,"action":"launch","service":"socket"}"#.into(),
        ))
        .await
        .unwrap();
    let unsupported: Value =
        serde_json::from_str(socket.next().await.unwrap().unwrap().to_text().unwrap()).unwrap();
    assert_eq!(unsupported["id"], 7);
    assert_eq!(unsupported["action"], "launch");
    assert_eq!(unsupported["service"], "socket");
    assert_eq!(unsupported["ok"], false);

    socket.close(None).await.unwrap();
    manager.shutdown().await;
    controller.shutdown().await;
}

fn definition(name: &str, command: impl Into<String>, cwd: &std::path::Path) -> ServiceDefinition {
    ServiceDefinition {
        name: name.into(),
        group: None,
        sort_order: 0,
        command: command.into(),
        cwd: cwd.to_string_lossy().into_owned(),
        env: BTreeMap::new(),
        auto_start: false,
        stop_timeout: 0.5,
    }
}

async fn wait_for_log(manager: &ServiceManager, service: &str, needle: &str) {
    for _ in 0..100 {
        if manager
            .get_logs(service, 2_000)
            .await
            .unwrap()
            .iter()
            .any(|entry| entry.message.contains(needle))
        {
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("expected {service} logs to contain {needle:?}");
}

#[tokio::test]
async fn manager_serializes_lifecycle_updates_and_delete_stops_the_process() {
    let directory = tempdir().unwrap();
    let manager = ServiceManager::new(directory.path()).unwrap();
    manager.initialize().await.unwrap();

    let command = if cfg!(windows) {
        "echo %SERVICE_TEST_VALUE% & ping -n 30 127.0.0.1 >NUL"
    } else {
        "printf '%s\\n' \"$SERVICE_TEST_VALUE\"; sleep 30"
    };
    let mut service = definition("lifecycle", command, directory.path());
    service
        .env
        .insert("SERVICE_TEST_VALUE".into(), "first".into());
    manager.add_service(service.clone()).await.unwrap();

    let (first, second) = tokio::join!(manager.start("lifecycle"), manager.start("lifecycle"));
    let first = first.unwrap();
    let second = second.unwrap();
    assert_eq!(first.pid, second.pid);
    assert_eq!(first.restart_count, 0);
    wait_for_log(&manager, "lifecycle", "first").await;

    service.command = command.replace("30", "29");
    service
        .env
        .insert("SERVICE_TEST_VALUE".into(), "second".into());
    let updated = manager.update_service("lifecycle", service).await.unwrap();
    assert_eq!(updated.pid, first.pid);
    assert!(updated.command.contains("29"));

    let restarted = manager.restart("lifecycle").await.unwrap();
    assert_eq!(restarted.state, ServiceState::Running);
    assert_eq!(restarted.restart_count, 1);
    wait_for_log(&manager, "lifecycle", "second").await;
    let running_pid = restarted.pid.unwrap();

    manager.delete_service("lifecycle").await.unwrap();
    assert!(manager.get_service("lifecycle").await.is_err());
    for _ in 0..40 {
        let mut system = sysinfo::System::new();
        let pid = sysinfo::Pid::from_u32(running_pid);
        system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[pid]), true);
        if system.process(pid).is_none() {
            manager.shutdown().await;
            return;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    manager.shutdown().await;
    panic!("deleted service process {running_pid} is still running");
}

#[tokio::test]
async fn logs_larger_than_the_live_buffer_are_loaded_from_persistent_storage() {
    let directory = tempdir().unwrap();
    let manager = ServiceManager::new(directory.path()).unwrap();
    manager.initialize().await.unwrap();
    let command = if cfg!(windows) {
        "for /L %i in (1,1,1050) do @echo line-%i"
    } else {
        "i=1; while [ $i -le 1050 ]; do echo line-$i; i=$((i+1)); done"
    };
    manager
        .add_service(definition("many-logs", command, directory.path()))
        .await
        .unwrap();
    manager.start("many-logs").await.unwrap();
    wait_for_log(&manager, "many-logs", "line-1050").await;

    let logs = manager.get_logs("many-logs", 1_050).await.unwrap();
    assert_eq!(logs.len(), 1_050);
    assert_eq!(logs.first().unwrap().message, "line-1");
    assert_eq!(logs.last().unwrap().message, "line-1050");
    manager.shutdown().await;
}

#[tokio::test]
async fn network_error_hint_is_macos_only_once_per_launch_and_preserves_original_logs() {
    let directory = tempdir().unwrap();
    let manager = ServiceManager::new(directory.path()).unwrap();
    manager.initialize().await.unwrap();
    let command = if cfg!(windows) {
        "echo stdout: No route to host& 1>&2 echo stderr: EHOSTUNREACH& 1>&2 echo stderr: No route to host& exit /b 3"
    } else {
        "printf '%s\n' 'stdout: No route to host'; printf '%s\n' 'stderr: EHOSTUNREACH' 'stderr: No route to host' >&2; exit 3"
    };
    manager
        .add_service(definition("network-error", command, directory.path()))
        .await
        .unwrap();

    for launch in 1..=2 {
        manager.start("network-error").await.unwrap();
        let expected_hints = usize::from(cfg!(target_os = "macos")) * launch;
        let logs = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let logs = manager.get_logs("network-error", 100).await.unwrap();
                let service = manager.get_service("network-error").await.unwrap();
                if service.state == ServiceState::Failed
                    && logs.len() >= 3 * launch + expected_hints
                {
                    break logs;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
        })
        .await
        .expect("network-error process should exit and flush its logs");

        for (stream, message) in [
            ("stdout", "stdout: No route to host"),
            ("stderr", "stderr: EHOSTUNREACH"),
            ("stderr", "stderr: No route to host"),
        ] {
            assert_eq!(
                logs.iter()
                    .filter(|entry| entry.stream == stream && entry.message == message)
                    .count(),
                launch,
                "original output must remain unchanged"
            );
        }
        assert_eq!(
            logs.iter()
                .filter(|entry| entry.message.starts_with("[Service Console]"))
                .count(),
            expected_hints,
            "stdout and stderr must share a hint limit that resets on restart"
        );
        let service = manager.get_service("network-error").await.unwrap();
        assert_eq!(service.exit_code, Some(3));
        assert!(
            service
                .last_error
                .as_deref()
                .unwrap()
                .starts_with("process exited with ")
        );
    }

    manager.shutdown().await;
    let restored = ServiceManager::new(directory.path()).unwrap();
    assert_eq!(
        restored.get_logs("network-error", 100).await.unwrap(),
        manager.get_logs("network-error", 100).await.unwrap(),
        "diagnostic hints and original logs should both be persisted"
    );
}

#[tokio::test]
async fn unrelated_errors_do_not_emit_a_local_network_hint() {
    let directory = tempdir().unwrap();
    let manager = ServiceManager::new(directory.path()).unwrap();
    manager.initialize().await.unwrap();
    let command = if cfg!(windows) {
        "echo Connection refused& echo Connection timed out& echo unrelated code 65& exit /b 1"
    } else {
        "printf '%s\n' 'Connection refused' 'Connection timed out' 'unrelated code 65'; exit 1"
    };
    manager
        .add_service(definition("other-error", command, directory.path()))
        .await
        .unwrap();
    manager.start("other-error").await.unwrap();
    wait_for_log(&manager, "other-error", "unrelated code 65").await;
    assert_eq!(manager.get_logs("other-error", 100).await.unwrap().len(), 3);
    manager.shutdown().await;
}

#[tokio::test]
async fn groups_persist_assignments_and_control_all_members() {
    let directory = tempdir().unwrap();
    let manager = ServiceManager::new(directory.path()).unwrap();
    manager.initialize().await.unwrap();
    manager.create_group("workers").await.unwrap();
    manager.create_group("empty").await.unwrap();

    let command = if cfg!(windows) {
        "ping -n 30 127.0.0.1 >NUL"
    } else {
        "sleep 30"
    };
    for name in ["worker-a", "worker-b"] {
        let mut service = definition(name, command, directory.path());
        service.group = Some("workers".into());
        manager.add_service(service).await.unwrap();
    }

    let started = manager.start_group("workers").await.unwrap();
    assert_eq!(started.action, "start");
    assert_eq!(started.services.len(), 2);
    assert!(started.errors.is_empty());
    assert!(
        started
            .services
            .iter()
            .all(|service| service.state == ServiceState::Running)
    );

    let stopped = manager.stop_group("workers").await.unwrap();
    assert_eq!(stopped.action, "stop");
    assert_eq!(stopped.services.len(), 2);
    assert!(stopped.errors.is_empty());
    assert!(
        stopped
            .services
            .iter()
            .all(|service| service.state == ServiceState::Stopped)
    );

    let moved = manager
        .move_service("worker-a", Some("empty".into()), Some(0))
        .await
        .unwrap();
    let moved_service = moved
        .iter()
        .find(|service| service.name == "worker-a")
        .unwrap();
    assert_eq!(moved_service.group.as_deref(), Some("empty"));
    assert_eq!(moved_service.sort_order, 0);
    let moved = manager
        .move_service("worker-a", Some("workers".into()), Some(1))
        .await
        .unwrap();
    let moved_service = moved
        .iter()
        .find(|service| service.name == "worker-a")
        .unwrap();
    let first_service = moved
        .iter()
        .find(|service| service.name == "worker-b")
        .unwrap();
    assert_eq!(moved_service.group.as_deref(), Some("workers"));
    assert_eq!(moved_service.sort_order, 1);
    assert_eq!(first_service.sort_order, 0);
    let moved = manager.assign_group("worker-a", None).await.unwrap();
    assert_eq!(moved.group, None);
    let ungrouped = manager.delete_group("workers").await.unwrap();
    assert_eq!(ungrouped.len(), 1);
    assert_eq!(ungrouped[0].name, "worker-b");
    assert_eq!(manager.list_groups().await, vec!["empty"]);

    manager.shutdown().await;
    drop(manager);

    let restored = ServiceManager::new(directory.path()).unwrap();
    assert_eq!(restored.list_groups().await, vec!["empty"]);
    assert!(
        restored
            .list_services()
            .await
            .iter()
            .all(|service| service.group.is_none())
    );
}

#[tokio::test]
async fn island_api_persists_preferences_broadcasts_updates_and_restarts_active_group_members() {
    use futures_util::StreamExt;

    let directory = tempdir().unwrap();
    let static_dir = directory.path().join("static");
    fs::create_dir_all(&static_dir).unwrap();
    fs::write(
        static_dir.join("index.html"),
        r#"<html data-theme-preference="system">__SERVICE_CONSOLE_THEME__</html>"#,
    )
    .unwrap();
    fs::write(
        static_dir.join("island.html"),
        r#"<html data-theme-preference="system">island:__SERVICE_CONSOLE_THEME__</html>"#,
    )
    .unwrap();
    fs::write(
        static_dir.join("jenkins.html"),
        r#"<html data-theme-preference="system">jenkins:__SERVICE_CONSOLE_THEME__</html>"#,
    )
    .unwrap();

    let manager = ServiceManager::new(directory.path()).unwrap();
    let controller = start_controller(
        manager.clone(),
        IpAddr::V4(Ipv4Addr::LOCALHOST),
        0,
        Some("island-token".into()),
        static_dir,
    )
    .await
    .unwrap();
    let client = reqwest::Client::new();
    let base = controller.base_url();

    // Standalone /island HTML route injects persisted theme with cache-control: no-store.
    let island_html = client.get(format!("{base}island")).send().await.unwrap();
    assert_eq!(island_html.status(), StatusCode::OK);
    assert_eq!(
        island_html
            .headers()
            .get("cache-control")
            .and_then(|value| value.to_str().ok()),
        Some("no-store")
    );
    assert!(island_html.text().await.unwrap().contains("island:system"));

    // Standalone /jenkins HTML route injects persisted theme with cache-control: no-store.
    let jenkins_html = client.get(format!("{base}jenkins")).send().await.unwrap();
    assert_eq!(jenkins_html.status(), StatusCode::OK);
    assert!(
        jenkins_html
            .text()
            .await
            .unwrap()
            .contains("jenkins:system")
    );

    // Verify default GET /api/island state before subscribing to live broadcasts.
    let initial_island: Value = client
        .get(format!("{base}api/island"))
        .bearer_auth("island-token")
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(initial_island["island"]["preferences"]["edge"], "top");

    // Connect WebSocket for live island state broadcasts.
    let (mut socket, _) = connect_async(format!(
        "ws://{}/ws/events?token=island-token",
        controller.address
    ))
    .await
    .unwrap();

    // Update preferences and confirm persistence + live WebSocket broadcast.
    let updated: Value = client
        .put(format!("{base}api/island/preferences"))
        .bearer_auth("island-token")
        .json(&json!({
            "edge": "right",
            "offset_ratio": 0.35,
            "hover_delay_ms": 180,
            "auto_expand_on_failure": false
        }))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(updated["island"]["preferences"]["edge"], "right");
    assert_eq!(updated["island"]["preferences"]["hover_delay_ms"], 180);
    assert_eq!(
        updated["island"]["preferences"]["auto_expand_on_failure"],
        false
    );

    let ws_update = tokio::time::timeout(Duration::from_secs(2), socket.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    let ws_json: Value = serde_json::from_str(ws_update.to_text().unwrap()).unwrap();
    assert_eq!(ws_json["type"], "island");
    assert_eq!(ws_json["data"]["preferences"]["edge"], "right");

    // Reject invalid layout bounds.
    let bad_layout = client
        .post(format!("{base}api/island/layout"))
        .bearer_auth("island-token")
        .json(&json!({"expanded": true, "width": 0, "height": 300}))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_layout.status(), StatusCode::BAD_REQUEST);

    // Toggle mode & open main with service focus.
    let mode_on: Value = client
        .post(format!("{base}api/island/mode"))
        .bearer_auth("island-token")
        .json(&json!({"active": true, "restore_main": false}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(mode_on["island"]["active"], true);

    // Opening settings or Jenkins keeps Island active (non-exclusive primary mode).
    let open_settings: Value = client
        .post(format!("{base}api/island/open-settings"))
        .bearer_auth("island-token")
        .json(&json!({"view": "services", "service": "api-svc"}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(open_settings["island"]["active"], true);

    let open_jenkins: Value = client
        .post(format!("{base}api/island/open-jenkins"))
        .bearer_auth("island-token")
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(open_jenkins["island"]["active"], true);

    // Disabling Jenkins rejects /api/island/open-jenkins cleanly.
    client
        .put(format!("{base}api/ui-preferences"))
        .bearer_auth("island-token")
        .json(&json!({"jenkins_enabled": false}))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap();
    let blocked_jenkins = client
        .post(format!("{base}api/island/open-jenkins"))
        .bearer_auth("island-token")
        .send()
        .await
        .unwrap();
    assert_eq!(blocked_jenkins.status(), StatusCode::CONFLICT);

    // Group restart with active_only=true restarts only running/failed members.
    manager.create_group("backend").await.unwrap();
    let command = if cfg!(windows) {
        "ping -n 30 127.0.0.1 >NUL"
    } else {
        "sleep 30"
    };
    for name in ["api-active", "api-stopped"] {
        let mut service = definition(name, command, directory.path());
        service.group = Some("backend".into());
        manager.add_service(service).await.unwrap();
    }
    manager.start("api-active").await.unwrap();

    let restarted: Value = client
        .post(format!(
            "{base}api/service-groups/backend/restart?active_only=true"
        ))
        .bearer_auth("island-token")
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(restarted["result"]["action"], "restart");
    let restarted_services = restarted["result"]["services"].as_array().unwrap();
    assert_eq!(restarted_services.len(), 1);
    assert_eq!(restarted_services[0]["name"], "api-active");
    assert_eq!(restarted_services[0]["state"], "RUNNING");

    let stopped_service = manager.get_service("api-stopped").await.unwrap();
    assert_eq!(stopped_service.state, ServiceState::Stopped);

    manager.shutdown().await;
    controller.shutdown().await;
}

#[tokio::test]
async fn app_quit_endpoint_triggers_desktop_exit_callback_and_rejects_headless_mode() {
    let directory = tempdir().unwrap();
    let static_dir = directory.path().join("static");
    fs::create_dir_all(&static_dir).unwrap();
    fs::write(static_dir.join("index.html"), "<html></html>").unwrap();
    fs::write(
        static_dir.join("quit-confirm.html"),
        "<html data-theme-preference=\"system\">__SERVICE_CONSOLE_THEME__</html>",
    )
    .unwrap();

    // Standalone controller without a desktop exit callback rejects /api/app/quit.
    let headless_manager = ServiceManager::new(directory.path()).unwrap();
    let headless = start_controller(
        headless_manager.clone(),
        IpAddr::V4(Ipv4Addr::LOCALHOST),
        0,
        Some("quit-token".into()),
        &static_dir,
    )
    .await
    .unwrap();
    let client = reqwest::Client::new();
    let conflict = client
        .post(format!("{}api/app/quit", headless.base_url()))
        .bearer_auth("quit-token")
        .send()
        .await
        .unwrap();
    assert_eq!(conflict.status(), StatusCode::CONFLICT);
    headless_manager.shutdown().await;
    headless.shutdown().await;

    // Desktop-attached controller serves themed /quit-confirm and handles cancel & quit callbacks.
    let exited = Arc::new(AtomicBool::new(false));
    let exited_flag = Arc::clone(&exited);
    let cancelled = Arc::new(AtomicBool::new(false));
    let cancelled_flag = Arc::clone(&cancelled);
    let desktop_manager = ServiceManager::new(directory.path()).unwrap();
    UiPreferencesStore::new(directory.path())
        .save_theme("dark")
        .unwrap();
    let desktop = start_controller_with_update_exit(
        desktop_manager.clone(),
        IpAddr::V4(Ipv4Addr::LOCALHOST),
        0,
        Some("quit-token".into()),
        &static_dir,
        Some(Arc::new(move || {
            exited_flag.store(true, Ordering::SeqCst);
        })),
    )
    .await
    .unwrap();
    desktop.set_quit_cancel_handler(Arc::new(move || {
        cancelled_flag.store(true, Ordering::SeqCst);
    }));

    let html = client
        .get(format!("{}quit-confirm", desktop.base_url()))
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .text()
        .await
        .unwrap();
    assert!(html.contains("data-theme-preference=\"dark\""));

    let cancel_payload: Value = client
        .post(format!("{}api/app/quit-cancel", desktop.base_url()))
        .bearer_auth("quit-token")
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(cancel_payload["cancelled"], true);
    assert!(cancelled.load(Ordering::SeqCst));

    let payload: Value = client
        .post(format!("{}api/app/quit", desktop.base_url()))
        .bearer_auth("quit-token")
        .send()
        .await
        .unwrap()
        .error_for_status()
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(payload["quitting"], true);

    tokio::time::sleep(Duration::from_millis(80)).await;
    assert!(exited.load(Ordering::SeqCst));

    desktop_manager.shutdown().await;
    desktop.shutdown().await;
}
