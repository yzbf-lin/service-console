#![cfg(windows)]

use std::{
    os::windows::process::CommandExt,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

use service_console::process_guardian::{
    MANAGED_PROCESS_ID_ENV, ProcessGuardian, ProcessLease, STATE_FILENAME, resume_windows_process,
};
use sysinfo::{Pid, ProcessesToUpdate, System};
use tempfile::tempdir;
use uuid::Uuid;
use windows_sys::Win32::System::Threading::{CREATE_NEW_PROCESS_GROUP, CREATE_SUSPENDED};

#[tokio::test]
async fn startup_discards_reused_pids_but_rejects_unverified_live_leases() {
    let directory = tempdir().unwrap();
    let path = directory.path().join(STATE_FILENAME);
    let mut child = Command::new("cmd.exe")
        .args(["/D", "/Q"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let pid = Pid::from_u32(child.id());
    let mut system = System::new();
    system.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
    let start = system.process(pid).unwrap().start_time();
    let mut lease = ProcessLease::new(
        Uuid::new_v4().to_string(),
        "previous-service".into(),
        child.id(),
        None,
        0.1,
    );
    for (start_time, create_time, stale) in [
        (Some(start - 60), None, true),
        (None, Some((start - 60) as f64), true),
        (Some(start), None, false),
        (None, None, false),
    ] {
        lease.start_time = start_time;
        lease.create_time = create_time;
        let state = serde_json::json!({
            "version": 1,
            "owner": {"pid": child.id(), "start_time": start - 60},
            "leases": [lease],
        });
        std::fs::write(&path, state.to_string()).unwrap();
        let mut guardian = ProcessGuardian::new(directory.path());
        let result = guardian.ensure_started().await;
        assert!(child.try_wait().unwrap().is_none());
        if stale {
            result.unwrap();
            let saved: serde_json::Value =
                serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            assert_eq!(saved["leases"], serde_json::json!([]));
            guardian.shutdown().await.unwrap();
        } else {
            assert!(
                result
                    .unwrap_err()
                    .to_string()
                    .contains("could not be authenticated")
            );
            assert_eq!(std::fs::read_to_string(&path).unwrap(), state.to_string());
        }
    }
    drop(child.stdin.take());
    child.wait().unwrap();
}

#[tokio::test]
async fn startup_still_cleans_marked_descendants_after_root_pid_reuse() {
    let directory = tempdir().unwrap();
    let registration_id = Uuid::new_v4().to_string();
    let mut child = Command::new("cmd.exe")
        .args(["/D", "/Q"])
        .env(MANAGED_PROCESS_ID_ENV, &registration_id)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let state = serde_json::json!({
        "version": 1,
        "owner": {"pid": std::process::id(), "start_time": 1},
        "leases": [{
            "registration_id": registration_id,
            "service": "previous-service",
            "pid": std::process::id(),
            "start_time": 1,
            "stop_timeout": 0.1,
        }],
    });
    std::fs::write(directory.path().join(STATE_FILENAME), state.to_string()).unwrap();
    let mut guardian = ProcessGuardian::new(directory.path());
    guardian.ensure_started().await.unwrap();
    guardian.shutdown().await.unwrap();
    let deadline = Instant::now() + Duration::from_secs(3);
    while child.try_wait().unwrap().is_none() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(child.try_wait().unwrap().is_some());
}

#[tokio::test]
async fn job_object_reaps_a_suspended_process_after_ownership_pipe_eof() {
    let directory = tempdir().unwrap();
    let registration_id = Uuid::new_v4().to_string();
    let mut child = Command::new("cmd.exe")
        .args(["/D", "/S", "/C", "ping -t 127.0.0.1 > NUL"])
        .env(MANAGED_PROCESS_ID_ENV, &registration_id)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NEW_PROCESS_GROUP | CREATE_SUSPENDED)
        .spawn()
        .unwrap();
    let pid = child.id();
    let mut guardian = ProcessGuardian::new(directory.path());
    guardian
        .track(ProcessLease::new(
            registration_id,
            "windows-crash-fixture".into(),
            pid,
            None,
            0.1,
        ))
        .await
        .unwrap();
    resume_windows_process(pid).unwrap();

    drop(guardian);
    let deadline = Instant::now() + Duration::from_secs(8);
    while child.try_wait().unwrap().is_none() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(50));
    }
    assert!(child.try_wait().unwrap().is_some());
}
