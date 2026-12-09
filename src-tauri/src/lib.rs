mod desktop_theme;
pub mod error;
pub mod island;
pub mod jenkins;
pub mod manager;
pub mod mcp_bridge;
pub mod mcp_integration;
pub mod models;
pub mod preferences;
pub mod process_guardian;
pub mod runtime;
pub mod runtime_log;
pub mod server;
pub mod shell_environment;
pub mod store;
pub mod system;
pub mod update;
pub mod update_helper;

use std::{
    net::{IpAddr, Ipv4Addr},
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

use manager::ServiceManager;
use models::ServiceState;
use runtime::{RuntimeConnection, remove_runtime, runtime_path, write_runtime};
use server::{Controller, random_token, start_controller_with_update_exit};
use tauri::{
    Manager, WebviewUrl, WebviewWindowBuilder,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    window::Color,
};
use tokio::sync::Mutex;

const TRAY_ICON_ID: &str = "service-console-tray";
pub const QUIT_CONFIRM_WINDOW_LABEL: &str = "quit-confirm";

struct DesktopState {
    manager: Mutex<Option<Arc<ServiceManager>>>,
    controller: Mutex<Option<Controller>>,
    connection: Mutex<Option<RuntimeConnection>>,
    island: std::sync::Mutex<Option<Arc<island::IslandHub>>>,
    runtime_file: PathBuf,
    confirming_exit: AtomicBool,
    exiting: AtomicBool,
    shutdown_done: AtomicBool,
}

fn default_data_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".service-console")
}

fn source_static_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("static")
}

fn dismiss_quit_confirm_window(handle: &tauri::AppHandle) {
    let state = handle.state::<DesktopState>();
    state.confirming_exit.store(false, Ordering::SeqCst);
    let ui_handle = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        if let Some(window) = ui_handle.get_webview_window(QUIT_CONFIRM_WINDOW_LABEL) {
            let _ = window.hide();
            let _ = window.destroy();
        }
    });
}

fn focus_quit_confirm_window(window: &tauri::WebviewWindow) {
    let _ = window.center();
    let _ = window.unminimize();
    let _ = window.set_always_on_top(true);
    let _ = window.show();
    let _ = window.set_focus();
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            HWND_TOPMOST, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_SHOWWINDOW, SetWindowPos,
        };
        unsafe {
            SetWindowPos(
                hwnd.0,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW,
            );
        }
    }
}

fn build_quit_confirm_url(base_url: &str, token: &str, running_count: usize) -> String {
    format!("{base_url}quit-confirm?token={token}&running={running_count}")
}

fn request_confirmed_desktop_exit(handle: tauri::AppHandle) {
    let state = handle.state::<DesktopState>();
    if state.exiting.load(Ordering::SeqCst) {
        return;
    }

    // If the custom quit dialog is already open, just re-focus it cleanly.
    if let Some(existing) = handle.get_webview_window(QUIT_CONFIRM_WINDOW_LABEL) {
        let ui_handle = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            if let Some(window) = ui_handle.get_webview_window(QUIT_CONFIRM_WINDOW_LABEL) {
                focus_quit_confirm_window(&window);
            }
        });
        drop(existing);
        return;
    }

    if state.confirming_exit.swap(true, Ordering::SeqCst) {
        return;
    }

    let confirm_handle = handle.clone();
    tauri::async_runtime::spawn(async move {
        let (connection, running_count) = {
            let state = confirm_handle.state::<DesktopState>();
            let connection = state.connection.lock().await.clone();
            let manager = state.manager.lock().await.clone();
            let running_count = match manager {
                Some(manager) => manager
                    .list_services()
                    .await
                    .into_iter()
                    .filter(|service| {
                        matches!(
                            service.state,
                            ServiceState::Starting | ServiceState::Running | ServiceState::Stopping
                        )
                    })
                    .count(),
                None => 0,
            };
            (connection, running_count)
        };

        let Some(connection) = connection else {
            let state = confirm_handle.state::<DesktopState>();
            state.confirming_exit.store(false, Ordering::SeqCst);
            return;
        };

        let url_str =
            build_quit_confirm_url(&connection.base_url, &connection.token, running_count);
        let Ok(url) = url_str.parse() else {
            let state = confirm_handle.state::<DesktopState>();
            state.confirming_exit.store(false, Ordering::SeqCst);
            return;
        };

        let ui_handle = confirm_handle.clone();
        let _ = confirm_handle.run_on_main_thread(move || {
            let state = ui_handle.state::<DesktopState>();
            if state.exiting.load(Ordering::SeqCst) {
                state.confirming_exit.store(false, Ordering::SeqCst);
                return;
            }
            if let Some(existing) = ui_handle.get_webview_window(QUIT_CONFIRM_WINDOW_LABEL) {
                focus_quit_confirm_window(&existing);
                return;
            }
            let builder = WebviewWindowBuilder::new(
                &ui_handle,
                QUIT_CONFIRM_WINDOW_LABEL,
                WebviewUrl::External(url),
            )
            .title("退出 Service Console")
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .inner_size(452.0, 268.0)
            .center()
            .visible(false);

            match builder.build() {
                Ok(window) => {
                    let _ = window.set_background_color(Some(Color(0, 0, 0, 0)));
                    let close_handle = ui_handle.clone();
                    window.on_window_event(move |event| match event {
                        tauri::WindowEvent::CloseRequested { .. }
                        | tauri::WindowEvent::Destroyed => {
                            let state = close_handle.state::<DesktopState>();
                            state.confirming_exit.store(false, Ordering::SeqCst);
                        }
                        _ => {}
                    });
                    focus_quit_confirm_window(&window);
                }
                Err(error) => {
                    runtime_log::warn("desktop.quit_confirm_failed", error);
                    state.confirming_exit.store(false, Ordering::SeqCst);
                }
            }
        });
    });
}

fn request_desktop_exit(handle: tauri::AppHandle) {
    request_desktop_exit_with_code(handle, 0);
}

fn request_desktop_exit_with_code(handle: tauri::AppHandle, exit_code: i32) {
    let state = handle.state::<DesktopState>();
    if state.exiting.swap(true, Ordering::SeqCst) {
        return;
    }
    runtime_log::info(
        "desktop.exit_requested",
        format_args!("initiating clean desktop shutdown (code={exit_code})"),
    );

    if let Ok(guard) = state.island.lock()
        && let Some(hub) = guard.as_ref()
    {
        hub.begin_shutdown();
    }

    // Immediately hide and tear down all windows + tray icon on the UI thread so
    // Windows never marks a visible HWND as "Not Responding" while services stop.
    let ui_handle = handle.clone();
    let _ = handle.run_on_main_thread(move || {
        let _ = ui_handle.remove_tray_by_id(TRAY_ICON_ID);
        let windows: Vec<_> = ui_handle.webview_windows().into_values().collect();
        for window in &windows {
            let _ = window.hide();
        }
        for window in windows {
            let _ = window.destroy();
        }
    });

    // Run controller + service shutdown off the Win32 UI message loop thread.
    let shutdown_handle = handle.clone();
    tauri::async_runtime::spawn(async move {
        runtime_log::info(
            "desktop.shutdown",
            "stopping local controller and managed services",
        );
        let state = shutdown_handle.state::<DesktopState>();
        if let Some(controller) = state.controller.lock().await.take() {
            controller.shutdown().await;
        }
        if let Some(manager) = state.manager.lock().await.take() {
            manager.shutdown().await;
        }
        if let Some(connection) = state.connection.lock().await.take() {
            let _ = remove_runtime(&state.runtime_file, &connection.instance_id);
        }
        state.shutdown_done.store(true, Ordering::SeqCst);
        runtime_log::info("desktop.stopped", "application shutdown completed");
        shutdown_handle.exit(exit_code);
    });
}

fn setup_tray(handle: &tauri::AppHandle, island_hub: Arc<island::IslandHub>) -> tauri::Result<()> {
    let open_main =
        MenuItem::with_id(handle, "tray_open_main", "打开主控制台", true, None::<&str>)?;
    let toggle_island = MenuItem::with_id(
        handle,
        "tray_toggle_island",
        "切换灵动岛模式",
        true,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(handle)?;
    let quit = MenuItem::with_id(
        handle,
        "tray_quit",
        "退出 Service Console",
        true,
        None::<&str>,
    )?;
    let menu = Menu::with_items(handle, &[&open_main, &toggle_island, &separator, &quit])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ICON_ID)
        .tooltip("Service Console")
        .menu(&menu)
        .show_menu_on_left_click(false);
    if let Some(icon) = handle.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    let menu_hub = Arc::clone(&island_hub);
    let click_hub = island_hub;
    builder
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "tray_open_main" => {
                let hub = Arc::clone(&menu_hub);
                tauri::async_runtime::spawn(async move {
                    hub.open_main(None, false).await;
                });
            }
            "tray_toggle_island" => {
                let hub = Arc::clone(&menu_hub);
                tauri::async_runtime::spawn(async move {
                    let active = hub.snapshot().await.active;
                    hub.set_mode(!active, true).await;
                });
            }
            "tray_quit" => {
                request_confirmed_desktop_exit(app.clone());
            }
            _ => {}
        })
        .on_tray_icon_event(move |_tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let hub = Arc::clone(&click_hub);
                tauri::async_runtime::spawn(async move {
                    hub.open_main(None, false).await;
                });
            }
        })
        .build(handle)?;
    Ok(())
}

pub fn run_desktop() {
    let data_dir = std::env::var_os("SERVICE_CONSOLE_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(default_data_dir);
    match runtime_log::init(&data_dir) {
        Ok(path) => runtime_log::info(
            "desktop.start",
            format_args!(
                "version={} platform={}-{} log={}",
                env!("CARGO_PKG_VERSION"),
                std::env::consts::OS,
                std::env::consts::ARCH,
                path.display()
            ),
        ),
        Err(error) => eprintln!("runtime log initialization failed: {error}"),
    }
    let runtime_file = std::env::var_os("SERVICE_CONSOLE_RUNTIME_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| runtime_path(&data_dir));
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(DesktopState {
            manager: Mutex::new(None),
            controller: Mutex::new(None),
            connection: Mutex::new(None),
            island: std::sync::Mutex::new(None),
            runtime_file: runtime_file.clone(),
            confirming_exit: AtomicBool::new(false),
            exiting: AtomicBool::new(false),
            shutdown_done: AtomicBool::new(false),
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            let data_dir = data_dir.clone();
            let static_dir = app
                .path()
                .resource_dir()
                .ok()
                .map(|directory| directory.join("static"))
                .filter(|directory| directory.join("index.html").is_file())
                .unwrap_or_else(source_static_dir);
            tauri::async_runtime::spawn(async move {
                let startup = async {
                    let manager = ServiceManager::new(&data_dir)?;
                    let token = random_token();
                    let exit_handle = handle.clone();
                    let controller = start_controller_with_update_exit(
                        Arc::clone(&manager),
                        IpAddr::V4(Ipv4Addr::LOCALHOST),
                        0,
                        Some(token.clone()),
                        static_dir,
                        Some(Arc::new(move || request_desktop_exit(exit_handle.clone()))),
                    )
                    .await?;
                    let dismiss_handle = handle.clone();
                    controller.set_quit_cancel_handler(Arc::new(move || {
                        dismiss_quit_confirm_window(&dismiss_handle);
                    }));
                    let connection = RuntimeConnection::new(controller.base_url(), token);
                    let state = handle.state::<DesktopState>();
                    write_runtime(&state.runtime_file, &connection)?;
                    let island_hub = controller.island();
                    if let Ok(mut guard) = state.island.lock() {
                        *guard = Some(Arc::clone(&island_hub));
                    }
                    let island_commands = island_hub.attach_desktop().await;
                    island::spawn_desktop_island_controller(
                        handle.clone(),
                        Arc::clone(&island_hub),
                        connection.base_url.clone(),
                        connection.token.clone(),
                        island_commands,
                    );
                    if let Err(error) = setup_tray(&handle, Arc::clone(&island_hub)) {
                        runtime_log::warn("desktop.tray_failed", error);
                    }
                    let url = format!("{}?token={}", connection.base_url, connection.token)
                        .parse()
                        .map_err(|error| anyhow::anyhow!("invalid desktop URL: {error}"))?;
                    let mut theme_changes = controller.subscribe_theme();
                    let preference = theme_changes.borrow_and_update().clone();
                    let window_builder =
                        WebviewWindowBuilder::new(&handle, "main", WebviewUrl::External(url))
                            .title("Service Console")
                            .inner_size(1360.0, 860.0)
                            .min_inner_size(960.0, 640.0)
                            .theme(desktop_theme::preferred_theme(&preference))
                            .visible(false);
                    // Preserve native traffic lights, dragging and window management.
                    #[cfg(target_os = "macos")]
                    let window_builder =
                        window_builder.title_bar_style(tauri::TitleBarStyle::Transparent);
                    let window = window_builder.build()?;
                    desktop_theme::apply_preference(&window, &preference)?;
                    let theme_window = window.clone();
                    let close_handle = handle.clone();
                    let focus_hub = Arc::clone(&island_hub);
                    window.on_window_event(move |event| match event {
                        tauri::WindowEvent::ThemeChanged(theme) => {
                            if let Err(error) = desktop_theme::apply_chrome(&theme_window, *theme) {
                                runtime_log::warn("desktop.theme_failed", error);
                            }
                        }
                        tauri::WindowEvent::Focused(true) => {
                            // Enforce strict mutual exclusion if OS ever restores main window while Island is visible.
                            if !focus_hub.is_shutting_down()
                                && focus_hub.is_desktop_island_visible()
                                && theme_window.is_visible().unwrap_or(false)
                            {
                                let hub = Arc::clone(&focus_hub);
                                tauri::async_runtime::spawn(async move {
                                    hub.open_main(None, false).await;
                                });
                            }
                        }
                        tauri::WindowEvent::CloseRequested { api, .. } => {
                            // Default desktop close hides the window to the system tray instead of exiting.
                            let state = close_handle.state::<DesktopState>();
                            if state.exiting.load(Ordering::SeqCst) {
                                return;
                            }
                            api.prevent_close();
                            let _ = theme_window.hide();
                            runtime_log::info(
                                "desktop.window_hidden",
                                "main window closed to system tray",
                            );
                        }
                        _ => {}
                    });
                    window.show()?;
                    tauri::async_runtime::spawn(async move {
                        while theme_changes.changed().await.is_ok() {
                            let preference = theme_changes.borrow_and_update().clone();
                            if let Err(error) =
                                desktop_theme::apply_preference(&window, &preference)
                            {
                                runtime_log::warn("desktop.theme_failed", error);
                            }
                        }
                    });
                    crate::update_helper::write_ready_marker_from_env()?;
                    if state.exiting.load(Ordering::SeqCst) {
                        controller.shutdown().await;
                        manager.shutdown().await;
                        let _ = remove_runtime(&state.runtime_file, &connection.instance_id);
                        return anyhow::Ok(());
                    }
                    *state.manager.lock().await = Some(manager);
                    *state.controller.lock().await = Some(controller);
                    *state.connection.lock().await = Some(connection);
                    runtime_log::info(
                        "desktop.ready",
                        "main window and local controller are ready",
                    );
                    anyhow::Ok(())
                }
                .await;
                if let Err(error) = startup {
                    runtime_log::error("desktop.start_failed", format_args!("{error:#}"));
                    request_desktop_exit_with_code(handle, 1);
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build Service Console desktop application");

    app.run(|handle, event| match event {
        tauri::RunEvent::ExitRequested { api, .. } => {
            let state = handle.state::<DesktopState>();
            if !state.shutdown_done.load(Ordering::SeqCst) {
                api.prevent_exit();
                request_desktop_exit(handle.clone());
            }
        }
        tauri::RunEvent::Exit => {
            let state = handle.state::<DesktopState>();
            if let Ok(guard) = state.island.lock()
                && let Some(hub) = guard.as_ref()
            {
                hub.begin_shutdown();
            }
            for (_, window) in handle.webview_windows() {
                let _ = window.hide();
            }
            let _ = handle.remove_tray_by_id(TRAY_ICON_ID);
            tauri::async_runtime::block_on(async {
                if let Some(controller) = state.controller.lock().await.take() {
                    controller.shutdown().await;
                }
                if let Some(manager) = state.manager.lock().await.take() {
                    manager.shutdown().await;
                }
                if let Some(connection) = state.connection.lock().await.take() {
                    let _ = remove_runtime(&state.runtime_file, &connection.instance_id);
                }
            });
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::build_quit_confirm_url;

    #[test]
    fn quit_confirm_url_includes_auth_token_and_running_count() {
        assert_eq!(
            build_quit_confirm_url("http://127.0.0.1:4321/", "abc123", 2),
            "http://127.0.0.1:4321/quit-confirm?token=abc123&running=2"
        );
    }
}
