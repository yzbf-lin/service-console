use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
#[cfg(not(windows))]
use tauri::LogicalSize;
#[cfg(windows)]
use tauri::PhysicalSize;
use tauri::{
    AppHandle, Manager, PhysicalPosition, Position, Size, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent, window::Color,
};
use tokio::sync::{Mutex, RwLock, broadcast, mpsc};

use crate::{
    error::{AppError, AppResult},
    preferences::{IslandEdge, IslandPreferences, IslandPreferencesPatch, UiPreferencesStore},
    runtime_log,
};

pub const ISLAND_WINDOW_LABEL: &str = "island";
pub const MAIN_WINDOW_LABEL: &str = "main";

const DEFAULT_COLLAPSED_HORIZONTAL_WIDTH: f64 = 324.0;
const DEFAULT_COLLAPSED_HORIZONTAL_HEIGHT: f64 = 52.0;
const DEFAULT_COLLAPSED_VERTICAL_WIDTH: f64 = 58.0;
const DEFAULT_COLLAPSED_VERTICAL_HEIGHT: f64 = 176.0;

const MIN_WINDOW_WIDTH_LOGICAL: f64 = 44.0;
const MAX_WINDOW_WIDTH_LOGICAL: f64 = 560.0;
const MIN_WINDOW_HEIGHT_LOGICAL: f64 = 36.0;
const MAX_WINDOW_HEIGHT_LOGICAL: f64 = 680.0;
const MAGNETIC_CENTER_THRESHOLD_LOGICAL: f64 = 72.0;
const EDGE_SAFETY_MARGIN_LOGICAL: f64 = 16.0;
const GLIDE_STEPS: usize = 10;
const GLIDE_DURATION_MS: u64 = 130;
const DRAG_SETTLE_DEBOUNCE_MS: u64 = 140;
const TOPMOST_WATCHDOG_MS: u64 = 1_500;
const PREWARM_DELAY_MS: u64 = 1_200;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct MonitorGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub work_x: i32,
    pub work_y: i32,
    pub work_width: u32,
    pub work_height: u32,
    pub scale_factor: f64,
}

impl MonitorGeometry {
    fn from_tauri(monitor: &tauri::Monitor) -> Self {
        let pos = monitor.position();
        let size = monitor.size();
        let work = monitor.work_area();
        Self {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            work_x: work.position.x,
            work_y: work.position.y,
            work_width: work.size.width,
            work_height: work.size.height,
            scale_factor: monitor.scale_factor().max(0.5),
        }
    }
}

pub fn default_collapsed_logical_size(edge: IslandEdge) -> (f64, f64) {
    if edge.is_vertical() {
        (
            DEFAULT_COLLAPSED_VERTICAL_WIDTH,
            DEFAULT_COLLAPSED_VERTICAL_HEIGHT,
        )
    } else {
        (
            DEFAULT_COLLAPSED_HORIZONTAL_WIDTH,
            DEFAULT_COLLAPSED_HORIZONTAL_HEIGHT,
        )
    }
}

pub fn clamp_island_logical_size(monitor: MonitorGeometry, width: f64, height: f64) -> (f64, f64) {
    let scale = monitor.scale_factor.max(0.5);
    let max_screen_w = ((monitor.work_width as f64) / scale - EDGE_SAFETY_MARGIN_LOGICAL)
        .max(MIN_WINDOW_WIDTH_LOGICAL);
    let max_screen_h = ((monitor.work_height as f64) / scale - EDGE_SAFETY_MARGIN_LOGICAL)
        .max(MIN_WINDOW_HEIGHT_LOGICAL);
    let safe_w = if width.is_finite() {
        width
    } else {
        DEFAULT_COLLAPSED_HORIZONTAL_WIDTH
    };
    let safe_h = if height.is_finite() {
        height
    } else {
        DEFAULT_COLLAPSED_HORIZONTAL_HEIGHT
    };
    (
        safe_w
            .clamp(
                MIN_WINDOW_WIDTH_LOGICAL,
                MAX_WINDOW_WIDTH_LOGICAL.min(max_screen_w),
            )
            .round(),
        safe_h
            .clamp(
                MIN_WINDOW_HEIGHT_LOGICAL,
                MAX_WINDOW_HEIGHT_LOGICAL.min(max_screen_h),
            )
            .round(),
    )
}

pub fn compute_docked_position(
    monitor: MonitorGeometry,
    edge: IslandEdge,
    offset_ratio: f64,
    phys_width: u32,
    phys_height: u32,
) -> (i32, i32) {
    let ratio = if offset_ratio.is_finite() {
        offset_ratio.clamp(0.0, 1.0)
    } else {
        0.5
    };
    let win_w = phys_width as i32;
    let win_h = phys_height as i32;
    let mon_w = monitor.width as i32;
    let work_w = monitor.work_width as i32;
    let work_h = monitor.work_height as i32;

    match edge {
        IslandEdge::Top => {
            let span = (work_w - win_w).max(0);
            let x = monitor.work_x + ((span as f64) * ratio).round() as i32;
            let y = monitor.y;
            (x, y)
        }
        IslandEdge::Bottom => {
            let span = (work_w - win_w).max(0);
            let x = monitor.work_x + ((span as f64) * ratio).round() as i32;
            let y = monitor.work_y + (work_h - win_h).max(0);
            (x, y)
        }
        IslandEdge::Left => {
            let x = monitor.x;
            let span = (work_h - win_h).max(0);
            let y = monitor.work_y + ((span as f64) * ratio).round() as i32;
            (x, y)
        }
        IslandEdge::Right => {
            let x = monitor.x + (mon_w - win_w).max(0);
            let span = (work_h - win_h).max(0);
            let y = monitor.work_y + ((span as f64) * ratio).round() as i32;
            (x, y)
        }
    }
}

pub fn snap_window_to_edge(
    monitor: MonitorGeometry,
    win_x: i32,
    win_y: i32,
    phys_width: u32,
    phys_height: u32,
) -> (IslandEdge, f64) {
    let win_w = phys_width as i32;
    let win_h = phys_height as i32;
    let mon_right = monitor.x + monitor.width as i32;
    let work_bottom = monitor.work_y + monitor.work_height as i32;

    let dist_top = (win_y - monitor.y).max(0);
    let dist_bottom = (work_bottom - (win_y + win_h)).max(0);
    let dist_left = (win_x - monitor.x).max(0);
    let dist_right = (mon_right - (win_x + win_w)).max(0);

    // Slight priority order on exact ties: Top > Left > Right > Bottom.
    let mut best_edge = IslandEdge::Top;
    let mut best_dist = dist_top;
    for (edge, dist) in [
        (IslandEdge::Left, dist_left),
        (IslandEdge::Right, dist_right),
        (IslandEdge::Bottom, dist_bottom),
    ] {
        if dist < best_dist {
            best_dist = dist;
            best_edge = edge;
        }
    }

    let center_threshold = MAGNETIC_CENTER_THRESHOLD_LOGICAL * monitor.scale_factor.max(0.5);
    let offset_ratio = match best_edge {
        IslandEdge::Top | IslandEdge::Bottom => {
            let span = (monitor.work_width as i32 - win_w).max(0);
            if span == 0 {
                0.5
            } else {
                let win_center_x = win_x as f64 + (win_w as f64) / 2.0;
                let work_center_x = monitor.work_x as f64 + (monitor.work_width as f64) / 2.0;
                if (win_center_x - work_center_x).abs() <= center_threshold {
                    0.5
                } else {
                    ((win_x - monitor.work_x) as f64 / span as f64).clamp(0.0, 1.0)
                }
            }
        }
        IslandEdge::Left | IslandEdge::Right => {
            let span = (monitor.work_height as i32 - win_h).max(0);
            if span == 0 {
                0.5
            } else {
                let win_center_y = win_y as f64 + (win_h as f64) / 2.0;
                let work_center_y = monitor.work_y as f64 + (monitor.work_height as f64) / 2.0;
                if (win_center_y - work_center_y).abs() <= center_threshold {
                    0.5
                } else {
                    ((win_y - monitor.work_y) as f64 / span as f64).clamp(0.0, 1.0)
                }
            }
        }
    };

    (best_edge, (offset_ratio * 1000.0).round() / 1000.0)
}

pub fn interpolate_glide(from: (i32, i32), to: (i32, i32), progress: f64) -> (i32, i32) {
    let t = progress.clamp(0.0, 1.0);
    let eased = 1.0 - (1.0 - t).powi(3);
    let x = from.0 as f64 + (to.0 - from.0) as f64 * eased;
    let y = from.1 as f64 + (to.1 - from.1) as f64 * eased;
    (x.round() as i32, y.round() as i32)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct IslandSnapshot {
    pub desktop_supported: bool,
    pub active: bool,
    pub expanded: bool,
    pub preferences: IslandPreferences,
}

#[derive(Debug, Clone)]
pub enum IslandCommand {
    SetMode {
        active: bool,
        restore_main: bool,
    },
    UpdatePreferences(IslandPreferences),
    SetLayout {
        expanded: bool,
        width: f64,
        height: f64,
    },
    StartDrag,
    OpenMain {
        service: Option<String>,
        keep_island: bool,
    },
}

pub struct IslandHub {
    preferences_store: UiPreferencesStore,
    state: RwLock<IslandSnapshot>,
    events: broadcast::Sender<Value>,
    desktop_commands: RwLock<Option<mpsc::UnboundedSender<IslandCommand>>>,
    shutting_down: AtomicBool,
    desktop_island_visible: AtomicBool,
}

impl IslandHub {
    pub fn new(preferences_store: UiPreferencesStore) -> Arc<Self> {
        let preferences = preferences_store.load_island();
        let (events, _) = broadcast::channel(64);
        Arc::new(Self {
            preferences_store,
            state: RwLock::new(IslandSnapshot {
                desktop_supported: false,
                active: false,
                expanded: false,
                preferences,
            }),
            events,
            desktop_commands: RwLock::new(None),
            shutting_down: AtomicBool::new(false),
            desktop_island_visible: AtomicBool::new(false),
        })
    }

    pub fn begin_shutdown(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        self.desktop_island_visible.store(false, Ordering::SeqCst);
    }

    pub fn is_shutting_down(&self) -> bool {
        self.shutting_down.load(Ordering::SeqCst)
    }

    pub fn is_desktop_island_visible(&self) -> bool {
        self.desktop_island_visible.load(Ordering::SeqCst)
    }

    fn set_desktop_island_visible(&self, visible: bool) {
        self.desktop_island_visible.store(visible, Ordering::SeqCst);
    }

    pub async fn attach_desktop(&self) -> mpsc::UnboundedReceiver<IslandCommand> {
        let (tx, rx) = mpsc::unbounded_channel();
        *self.desktop_commands.write().await = Some(tx);
        let snapshot = {
            let mut state = self.state.write().await;
            state.desktop_supported = true;
            state.clone()
        };
        self.broadcast_state(&snapshot);
        rx
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Value> {
        self.events.subscribe()
    }

    pub async fn snapshot(&self) -> IslandSnapshot {
        self.state.read().await.clone()
    }

    pub async fn update_preferences(
        &self,
        patch: IslandPreferencesPatch,
    ) -> AppResult<IslandSnapshot> {
        let current = self.state.read().await.preferences.clone();
        let next_prefs = patch.apply_to(&current)?;
        let saved = self.preferences_store.save_island(&next_prefs)?;
        let snapshot = {
            let mut state = self.state.write().await;
            state.preferences = saved.clone();
            state.clone()
        };
        self.send_desktop(IslandCommand::UpdatePreferences(saved))
            .await;
        self.broadcast_state(&snapshot);
        Ok(snapshot)
    }

    pub async fn commit_snapped_edge(
        &self,
        edge: IslandEdge,
        offset_ratio: f64,
    ) -> AppResult<IslandSnapshot> {
        let current = self.state.read().await.preferences.clone();
        let mut next = current;
        next.edge = edge;
        next.offset_ratio = offset_ratio;
        let saved = self.preferences_store.save_island(&next)?;
        let snapshot = {
            let mut state = self.state.write().await;
            state.preferences = saved;
            state.clone()
        };
        self.broadcast_state(&snapshot);
        Ok(snapshot)
    }

    pub async fn set_mode(&self, active: bool, restore_main: bool) -> IslandSnapshot {
        let snapshot = {
            let mut state = self.state.write().await;
            state.active = active;
            state.expanded = false;
            state.clone()
        };
        self.send_desktop(IslandCommand::SetMode {
            active,
            restore_main,
        })
        .await;
        self.broadcast_state(&snapshot);
        snapshot
    }

    pub async fn set_layout(
        &self,
        expanded: bool,
        width: f64,
        height: f64,
    ) -> AppResult<IslandSnapshot> {
        if !width.is_finite() || !height.is_finite() || width <= 0.0 || height <= 0.0 {
            return Err(AppError::bad_request(
                "island layout width and height must be positive finite numbers",
            ));
        }
        let snapshot = {
            let mut state = self.state.write().await;
            state.expanded = expanded;
            state.clone()
        };
        self.send_desktop(IslandCommand::SetLayout {
            expanded,
            width,
            height,
        })
        .await;
        // Layout updates are local window geometry syncs; do not echo back over WebSocket.
        Ok(snapshot)
    }

    pub async fn start_drag(&self) -> IslandSnapshot {
        self.send_desktop(IslandCommand::StartDrag).await;
        self.snapshot().await
    }

    pub async fn open_main(&self, service: Option<String>, _keep_island: bool) -> IslandSnapshot {
        let normalized_service = service
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        // Strict mutual exclusion: opening desktop main window always exits Island mode.
        let snapshot = {
            let mut state = self.state.write().await;
            state.active = false;
            state.expanded = false;
            state.clone()
        };
        self.send_desktop(IslandCommand::OpenMain {
            service: normalized_service.clone(),
            keep_island: false,
        })
        .await;
        self.broadcast_state(&snapshot);
        if let Some(name) = normalized_service {
            let _ = self.events.send(json!({
                "type": "focus_service",
                "service": name,
            }));
        }
        snapshot
    }

    async fn send_desktop(&self, command: IslandCommand) {
        if let Some(sender) = self.desktop_commands.read().await.as_ref() {
            let _ = sender.send(command);
        }
    }

    fn broadcast_state(&self, snapshot: &IslandSnapshot) {
        let _ = self.events.send(json!({
            "type": "island",
            "data": snapshot,
        }));
    }
}

#[derive(Clone)]
struct IslandWindowTracker {
    programmatic_move: Arc<AtomicBool>,
    dragging: Arc<AtomicBool>,
    move_generation: Arc<AtomicU64>,
    logical_size: Arc<Mutex<(f64, f64)>>,
}

impl IslandWindowTracker {
    fn new(edge: IslandEdge) -> Self {
        Self {
            programmatic_move: Arc::new(AtomicBool::new(false)),
            dragging: Arc::new(AtomicBool::new(false)),
            move_generation: Arc::new(AtomicU64::new(0)),
            logical_size: Arc::new(Mutex::new(default_collapsed_logical_size(edge))),
        }
    }
}

pub fn spawn_desktop_island_controller(
    handle: AppHandle,
    hub: Arc<IslandHub>,
    base_url: String,
    token: String,
    mut commands: mpsc::UnboundedReceiver<IslandCommand>,
) {
    tauri::async_runtime::spawn(async move {
        let initial_edge = hub.snapshot().await.preferences.edge;
        let tracker = IslandWindowTracker::new(initial_edge);

        // Pre-warm the hidden island WebView in the background so entering Island mode is instant.
        {
            let warm_handle = handle.clone();
            let warm_hub = Arc::clone(&hub);
            let warm_tracker = tracker.clone();
            let warm_base_url = base_url.clone();
            let warm_token = token.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(PREWARM_DELAY_MS)).await;
                if warm_hub.is_shutting_down() {
                    return;
                }
                let prefs = warm_hub.snapshot().await.preferences;
                let _ = ensure_island_window(
                    &warm_handle,
                    &warm_hub,
                    &warm_tracker,
                    &warm_base_url,
                    &warm_token,
                    &prefs,
                )
                .await;
            });
        }

        // Keep the visible island pinned on the absolute highest Z-order layer.
        {
            let watch_handle = handle.clone();
            let watch_hub = Arc::clone(&hub);
            let watch_tracker = tracker.clone();
            tauri::async_runtime::spawn(async move {
                let mut interval =
                    tokio::time::interval(Duration::from_millis(TOPMOST_WATCHDOG_MS));
                loop {
                    interval.tick().await;
                    if watch_hub.is_shutting_down() {
                        break;
                    }
                    if watch_tracker.dragging.load(Ordering::SeqCst) {
                        continue;
                    }
                    if !watch_hub.snapshot().await.active {
                        continue;
                    }
                    if watch_hub.is_shutting_down() {
                        break;
                    }
                    if watch_handle
                        .get_webview_window(crate::QUIT_CONFIRM_WINDOW_LABEL)
                        .is_some()
                    {
                        continue;
                    }
                    if let Some(island) = watch_handle.get_webview_window(ISLAND_WINDOW_LABEL)
                        && island.is_visible().unwrap_or(false)
                    {
                        raise_island_topmost(&island);
                    }
                }
            });
        }

        while let Some(command) = commands.recv().await {
            if hub.is_shutting_down() {
                break;
            }
            match command {
                IslandCommand::SetMode {
                    active,
                    restore_main: _,
                } => {
                    if active {
                        let prefs = hub.snapshot().await.preferences;
                        // Strict mutual exclusion: hide desktop main window before showing Island.
                        hide_main_window(&handle);
                        match ensure_island_window(
                            &handle, &hub, &tracker, &base_url, &token, &prefs,
                        )
                        .await
                        {
                            Ok(island) => {
                                let (w, h) = default_collapsed_logical_size(prefs.edge);
                                *tracker.logical_size.lock().await = (w, h);
                                position_island_window(
                                    &island,
                                    &tracker,
                                    prefs.edge,
                                    prefs.offset_ratio,
                                    w,
                                    h,
                                    true,
                                );
                                hub.set_desktop_island_visible(true);
                            }
                            Err(error) => {
                                runtime_log::error("island.open_failed", error);
                                hub.set_desktop_island_visible(false);
                                {
                                    let mut state = hub.state.write().await;
                                    state.active = false;
                                    state.expanded = false;
                                }
                                restore_main_window(&handle);
                            }
                        }
                    } else {
                        hub.set_desktop_island_visible(false);
                        if let Some(island) = handle.get_webview_window(ISLAND_WINDOW_LABEL) {
                            hide_island_window(&island);
                        }
                        // Strict mutual exclusion: exiting Island always restores desktop main window.
                        restore_main_window(&handle);
                    }
                }
                IslandCommand::UpdatePreferences(prefs) => {
                    let snapshot = hub.snapshot().await;
                    if snapshot.active
                        && let Some(island) = handle.get_webview_window(ISLAND_WINDOW_LABEL)
                    {
                        let (w, h) = if snapshot.expanded {
                            *tracker.logical_size.lock().await
                        } else {
                            let next = default_collapsed_logical_size(prefs.edge);
                            *tracker.logical_size.lock().await = next;
                            next
                        };
                        position_island_window(
                            &island,
                            &tracker,
                            prefs.edge,
                            prefs.offset_ratio,
                            w,
                            h,
                            false,
                        );
                    }
                }
                IslandCommand::SetLayout {
                    expanded: _,
                    width,
                    height,
                } => {
                    let snapshot = hub.snapshot().await;
                    if snapshot.active
                        && let Some(island) = handle.get_webview_window(ISLAND_WINDOW_LABEL)
                    {
                        *tracker.logical_size.lock().await = (width, height);
                        position_island_window(
                            &island,
                            &tracker,
                            snapshot.preferences.edge,
                            snapshot.preferences.offset_ratio,
                            width,
                            height,
                            false,
                        );
                    }
                }
                IslandCommand::StartDrag => {
                    if let Some(island) = handle.get_webview_window(ISLAND_WINDOW_LABEL) {
                        tracker.dragging.store(true, Ordering::SeqCst);
                        let drag_window = island.clone();
                        let drag_tracker = tracker.clone();
                        let drag_hub = Arc::clone(&hub);
                        let _ = handle.run_on_main_thread(move || {
                            let _ = drag_window.start_dragging();
                            drag_tracker.dragging.store(false, Ordering::SeqCst);
                            let snap_window = drag_window.clone();
                            let snap_tracker = drag_tracker.clone();
                            let snap_hub = Arc::clone(&drag_hub);
                            tauri::async_runtime::spawn(async move {
                                snap_island_window_now(snap_window, snap_tracker, snap_hub).await;
                            });
                        });
                    }
                }
                IslandCommand::OpenMain {
                    service: _,
                    keep_island: _,
                } => {
                    hub.set_desktop_island_visible(false);
                    if let Some(island) = handle.get_webview_window(ISLAND_WINDOW_LABEL) {
                        hide_island_window(&island);
                    }
                    restore_main_window(&handle);
                }
            }
        }
    });
}

pub fn hide_island_window(window: &WebviewWindow) {
    let _ = window.hide();
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SW_HIDE, ShowWindow};
        unsafe {
            ShowWindow(hwnd.0, SW_HIDE);
        }
    }
}

fn hide_main_window(handle: &AppHandle) {
    if let Some(main) = handle.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = main.hide();
        #[cfg(windows)]
        if let Ok(hwnd) = main.hwnd() {
            use windows_sys::Win32::UI::WindowsAndMessaging::{SW_HIDE, ShowWindow};
            unsafe {
                ShowWindow(hwnd.0, SW_HIDE);
            }
        }
    }
}

fn restore_main_window(handle: &AppHandle) {
    if let Some(main) = handle.get_webview_window(MAIN_WINDOW_LABEL) {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
}

fn active_monitor_geometry(window: &WebviewWindow) -> Option<MonitorGeometry> {
    window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
        .map(|monitor| MonitorGeometry::from_tauri(&monitor))
}

#[cfg(windows)]
fn configure_native_overlay_window(window: &WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongPtrW, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE,
        SWP_NOOWNERZORDER, SWP_NOSIZE, SetWindowLongPtrW, SetWindowPos, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    };

    if let Ok(hwnd) = window.hwnd() {
        let hwnd = hwnd.0;
        unsafe {
            let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next_style = ex_style
                | (WS_EX_TOPMOST as isize)
                | (WS_EX_TOOLWINDOW as isize)
                | (WS_EX_NOACTIVATE as isize);
            if next_style != ex_style {
                SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_style);
            }
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
            );
        }
    }
}

#[cfg(not(windows))]
fn configure_native_overlay_window(window: &WebviewWindow) {
    let _ = window.set_always_on_top(true);
}

#[cfg(windows)]
fn raise_island_topmost(window: &WebviewWindow) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        HWND_TOPMOST, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER,
        SWP_NOSIZE, SetWindowPos,
    };

    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            SetWindowPos(
                hwnd.0,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS,
            );
        }
    }
}

#[cfg(not(windows))]
fn raise_island_topmost(window: &WebviewWindow) {
    let _ = window.set_always_on_top(true);
}

struct WindowBounds {
    x: i32,
    y: i32,
    #[cfg_attr(not(windows), allow(dead_code))]
    phys_w: u32,
    #[cfg_attr(not(windows), allow(dead_code))]
    phys_h: u32,
    #[cfg_attr(windows, allow(dead_code))]
    logical_w: f64,
    #[cfg_attr(windows, allow(dead_code))]
    logical_h: f64,
}

#[cfg(windows)]
fn apply_atomic_bounds(window: &WebviewWindow, bounds: WindowBounds, show: bool) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOOWNERZORDER, SetWindowPos,
    };

    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            SetWindowPos(
                hwnd.0,
                HWND_TOPMOST,
                bounds.x,
                bounds.y,
                bounds.phys_w as i32,
                bounds.phys_h as i32,
                SWP_NOACTIVATE | SWP_NOOWNERZORDER,
            );
        }
        // Always reveal through Tauri so tao's cached WindowFlags::VISIBLE stays in sync
        // with Win32 WS_VISIBLE (otherwise subsequent window.hide() calls become no-ops).
        if show {
            let _ = window.show();
            raise_island_topmost(window);
        }
        return;
    }
    let _ = window.set_size(Size::Physical(PhysicalSize::new(
        bounds.phys_w,
        bounds.phys_h,
    )));
    let _ = window.set_position(Position::Physical(PhysicalPosition::new(
        bounds.x, bounds.y,
    )));
    if show {
        let _ = window.show();
    }
}

#[cfg(not(windows))]
fn apply_atomic_bounds(window: &WebviewWindow, bounds: WindowBounds, show: bool) {
    let _ = window.set_size(Size::Logical(LogicalSize::new(
        bounds.logical_w,
        bounds.logical_h,
    )));
    let _ = window.set_position(Position::Physical(PhysicalPosition::new(
        bounds.x, bounds.y,
    )));
    let _ = window.set_always_on_top(true);
    if show {
        let _ = window.show();
    }
}

fn position_island_window(
    window: &WebviewWindow,
    tracker: &IslandWindowTracker,
    edge: IslandEdge,
    offset_ratio: f64,
    logical_width: f64,
    logical_height: f64,
    show: bool,
) {
    let Some(monitor) = active_monitor_geometry(window) else {
        return;
    };
    let (clamped_w, clamped_h) = clamp_island_logical_size(monitor, logical_width, logical_height);
    let phys_w = (clamped_w * monitor.scale_factor).round().max(1.0) as u32;
    let phys_h = (clamped_h * monitor.scale_factor).round().max(1.0) as u32;
    let (x, y) = compute_docked_position(monitor, edge, offset_ratio, phys_w, phys_h);

    tracker.programmatic_move.store(true, Ordering::SeqCst);
    apply_atomic_bounds(
        window,
        WindowBounds {
            x,
            y,
            phys_w,
            phys_h,
            logical_w: clamped_w,
            logical_h: clamped_h,
        },
        show,
    );
    let guard = Arc::clone(&tracker.programmatic_move);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(80)).await;
        guard.store(false, Ordering::SeqCst);
    });
}

async fn snap_island_window_now(
    window: WebviewWindow,
    tracker: IslandWindowTracker,
    hub: Arc<IslandHub>,
) {
    let Ok(true) = window.is_visible() else {
        return;
    };
    let Ok(pos) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.outer_size() else {
        return;
    };
    let Some(monitor) = active_monitor_geometry(&window) else {
        return;
    };

    let (edge, offset_ratio) = snap_window_to_edge(monitor, pos.x, pos.y, size.width, size.height);
    let snapshot = hub.snapshot().await;
    let (target_logical_w, target_logical_h) = if snapshot.expanded {
        *tracker.logical_size.lock().await
    } else {
        let collapsed = default_collapsed_logical_size(edge);
        *tracker.logical_size.lock().await = collapsed;
        collapsed
    };
    let (clamped_w, clamped_h) =
        clamp_island_logical_size(monitor, target_logical_w, target_logical_h);
    let target_phys_w = (clamped_w * monitor.scale_factor).round().max(1.0) as u32;
    let target_phys_h = (clamped_h * monitor.scale_factor).round().max(1.0) as u32;
    let target = compute_docked_position(monitor, edge, offset_ratio, target_phys_w, target_phys_h);

    tracker.programmatic_move.store(true, Ordering::SeqCst);
    let from = (pos.x, pos.y);
    let step_delay = Duration::from_millis((GLIDE_DURATION_MS / GLIDE_STEPS as u64).max(8));
    for step in 1..=GLIDE_STEPS {
        let progress = step as f64 / GLIDE_STEPS as f64;
        let (gx, gy) = interpolate_glide(from, target, progress);
        apply_atomic_bounds(
            &window,
            WindowBounds {
                x: gx,
                y: gy,
                phys_w: target_phys_w,
                phys_h: target_phys_h,
                logical_w: clamped_w,
                logical_h: clamped_h,
            },
            false,
        );
        if step < GLIDE_STEPS {
            tokio::time::sleep(step_delay).await;
        }
    }
    let _ = hub.commit_snapped_edge(edge, offset_ratio).await;
    tokio::time::sleep(Duration::from_millis(80)).await;
    tracker.programmatic_move.store(false, Ordering::SeqCst);
}

async fn ensure_island_window(
    handle: &AppHandle,
    hub: &Arc<IslandHub>,
    tracker: &IslandWindowTracker,
    base_url: &str,
    token: &str,
    prefs: &IslandPreferences,
) -> anyhow::Result<WebviewWindow> {
    if let Some(existing) = handle.get_webview_window(ISLAND_WINDOW_LABEL) {
        return Ok(existing);
    }

    let url = format!("{base_url}island?token={token}")
        .parse()
        .map_err(|error| anyhow::anyhow!("invalid island URL: {error}"))?;
    let (initial_w, initial_h) = default_collapsed_logical_size(prefs.edge);
    let window = WebviewWindowBuilder::new(handle, ISLAND_WINDOW_LABEL, WebviewUrl::External(url))
        .title("Service Console Island")
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .resizable(false)
        .inner_size(initial_w, initial_h)
        .visible(false)
        .build()?;
    let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
    configure_native_overlay_window(&window);

    let event_window = window.clone();
    let event_tracker = tracker.clone();
    let event_hub = Arc::clone(hub);
    let event_handle = handle.clone();
    window.on_window_event(move |event| {
        if event_hub.is_shutting_down() {
            return;
        }
        match event {
            WindowEvent::Moved(_) => {
                if event_tracker.programmatic_move.load(Ordering::SeqCst)
                    || event_tracker.dragging.load(Ordering::SeqCst)
                {
                    return;
                }
                let generation = event_tracker.move_generation.fetch_add(1, Ordering::SeqCst) + 1;
                let snap_window = event_window.clone();
                let snap_tracker = event_tracker.clone();
                let snap_hub = Arc::clone(&event_hub);
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(DRAG_SETTLE_DEBOUNCE_MS)).await;
                    if snap_hub.is_shutting_down()
                        || snap_tracker.move_generation.load(Ordering::SeqCst) != generation
                        || snap_tracker.programmatic_move.load(Ordering::SeqCst)
                        || snap_tracker.dragging.load(Ordering::SeqCst)
                    {
                        return;
                    }
                    snap_island_window_now(snap_window, snap_tracker, snap_hub).await;
                });
            }
            WindowEvent::ScaleFactorChanged { .. } => {
                let resnap_window = event_window.clone();
                let resnap_tracker = event_tracker.clone();
                let resnap_hub = Arc::clone(&event_hub);
                tauri::async_runtime::spawn(async move {
                    if resnap_hub.is_shutting_down() {
                        return;
                    }
                    let snapshot = resnap_hub.snapshot().await;
                    let (w, h) = *resnap_tracker.logical_size.lock().await;
                    position_island_window(
                        &resnap_window,
                        &resnap_tracker,
                        snapshot.preferences.edge,
                        snapshot.preferences.offset_ratio,
                        w,
                        h,
                        false,
                    );
                });
            }
            WindowEvent::Focused(false) => {
                if event_window.is_visible().unwrap_or(false) {
                    raise_island_topmost(&event_window);
                }
            }
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                hide_island_window(&event_window);
                restore_main_window(&event_handle);
                let close_hub = Arc::clone(&event_hub);
                tauri::async_runtime::spawn(async move {
                    close_hub.set_mode(false, true).await;
                });
            }
            _ => {}
        }
    });

    Ok(window)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn standard_monitor() -> MonitorGeometry {
        MonitorGeometry {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            work_x: 0,
            work_y: 0,
            work_width: 1920,
            work_height: 1040,
            scale_factor: 1.0,
        }
    }

    #[test]
    fn docks_flush_to_each_screen_edge_and_respects_bottom_taskbar() {
        let monitor = standard_monitor();
        assert_eq!(
            compute_docked_position(monitor, IslandEdge::Top, 0.5, 300, 44),
            (810, 0)
        );
        assert_eq!(
            compute_docked_position(monitor, IslandEdge::Left, 0.5, 52, 168),
            (0, 436)
        );
        assert_eq!(
            compute_docked_position(monitor, IslandEdge::Right, 0.25, 52, 168),
            (1868, 218)
        );
        assert_eq!(
            compute_docked_position(monitor, IslandEdge::Bottom, 0.5, 300, 44),
            (810, 996)
        );
    }

    #[test]
    fn magnetically_snaps_near_center_and_detects_nearest_edge() {
        let monitor = standard_monitor();

        // Near top-center: snaps cleanly to exact 0.5 notch center.
        assert_eq!(
            snap_window_to_edge(monitor, 845, 24, 300, 44),
            (IslandEdge::Top, 0.5)
        );

        // Far left along top edge: keeps top edge with left-biased ratio.
        let (edge, ratio) = snap_window_to_edge(monitor, 160, 18, 300, 44);
        assert_eq!(edge, IslandEdge::Top);
        assert!((ratio - 0.099).abs() < 0.01);

        // Near right border: snaps to right edge.
        let (edge, ratio) = snap_window_to_edge(monitor, 1810, 300, 52, 168);
        assert_eq!(edge, IslandEdge::Right);
        assert!((ratio - 0.344).abs() < 0.02);

        // Near bottom taskbar: snaps to bottom edge centered.
        assert_eq!(
            snap_window_to_edge(monitor, 820, 960, 300, 44),
            (IslandEdge::Bottom, 0.5)
        );
    }

    #[test]
    fn supports_high_dpi_and_negative_secondary_monitor_origins() {
        let secondary = MonitorGeometry {
            x: -2560,
            y: 0,
            width: 2560,
            height: 1440,
            work_x: -2560,
            work_y: 50,
            work_width: 2560,
            work_height: 1390,
            scale_factor: 2.0,
        };
        assert_eq!(
            compute_docked_position(secondary, IslandEdge::Top, 0.5, 600, 88),
            (-1580, 0)
        );
        assert_eq!(
            snap_window_to_edge(secondary, -2520, 620, 104, 336),
            (IslandEdge::Left, 0.5)
        );
    }

    #[test]
    fn glide_interpolation_starts_at_origin_and_lands_exactly_on_target() {
        assert_eq!(interpolate_glide((100, 200), (800, 0), 0.0), (100, 200));
        assert_eq!(interpolate_glide((100, 200), (800, 0), 1.0), (800, 0));
        let mid = interpolate_glide((0, 100), (100, 0), 0.5);
        // Cubic ease-out passes 50% distance before t=0.5 (at t=0.5, eased=0.875).
        assert_eq!(mid, (88, 13));
    }

    #[tokio::test]
    async fn island_and_main_window_remain_strictly_mutually_exclusive() {
        let dir = tempfile::tempdir().unwrap();
        let store = UiPreferencesStore::new(dir.path());
        let hub = IslandHub::new(store);

        let updated = hub
            .update_preferences(IslandPreferencesPatch {
                hide_main_window: Some(false),
                ..Default::default()
            })
            .await
            .unwrap();
        assert!(updated.preferences.hide_main_window);

        let active = hub.set_mode(true, true).await;
        assert!(active.active);

        // Even if a caller passes keep_island=true, opening main must exit Island mode.
        let returned = hub.open_main(Some("api".into()), true).await;
        assert!(!returned.active);
        assert!(!returned.expanded);
    }
}
