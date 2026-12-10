use std::{collections::HashMap, time::Duration};

use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

#[derive(Debug, Clone, Copy)]
pub struct ProcessMetrics {
    pub cpu_percent: f32,
    pub memory_rss: u64,
}

pub fn sample_metrics(pids: &[u32]) -> HashMap<u32, ProcessMetrics> {
    if pids.is_empty() {
        return HashMap::new();
    }
    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_cpu().with_memory(),
    );
    std::thread::sleep(Duration::from_millis(100));
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_cpu().with_memory(),
    );
    pids.iter()
        .copied()
        .filter(|pid| system.process(Pid::from_u32(*pid)).is_some())
        .map(|root| {
            let mut cpu_percent = 0.0;
            let mut memory_rss = 0;
            for (pid, process) in system.processes() {
                if pid.as_u32() == root || is_descendant(*pid, root, &system) {
                    cpu_percent += process.cpu_usage();
                    memory_rss += process.memory();
                }
            }
            (
                root,
                ProcessMetrics {
                    cpu_percent,
                    memory_rss,
                },
            )
        })
        .collect()
}

fn is_descendant(mut pid: Pid, root: u32, system: &System) -> bool {
    for _ in 0..128 {
        let Some(parent) = system.process(pid).and_then(sysinfo::Process::parent) else {
            return false;
        };
        if parent.as_u32() == root {
            return true;
        }
        if parent == pid {
            return false;
        }
        pid = parent;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sample_metrics_collects_current_process_and_ignores_empty_input() {
        assert!(sample_metrics(&[]).is_empty());

        let current_pid = std::process::id();
        let metrics = sample_metrics(&[current_pid]);
        let current = metrics
            .get(&current_pid)
            .expect("current process should be sampled");
        assert!(current.cpu_percent >= 0.0);
        assert!(current.memory_rss > 0);
    }
}
