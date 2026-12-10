use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::{
    error::{AppError, AppResult},
    models::expand_home,
};

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum IslandEdge {
    #[default]
    Top,
    Left,
    Right,
    Bottom,
}

impl IslandEdge {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Top => "top",
            Self::Left => "left",
            Self::Right => "right",
            Self::Bottom => "bottom",
        }
    }

    pub fn is_vertical(self) -> bool {
        matches!(self, Self::Left | Self::Right)
    }
}

fn default_offset_ratio() -> f64 {
    0.5
}

fn default_hover_delay_ms() -> u64 {
    220
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct IslandPreferences {
    #[serde(default)]
    pub edge: IslandEdge,
    #[serde(default = "default_offset_ratio")]
    pub offset_ratio: f64,
    #[serde(default = "default_hover_delay_ms")]
    pub hover_delay_ms: u64,
    #[serde(default = "default_true")]
    pub auto_expand_on_failure: bool,
    #[serde(default)]
    pub hide_main_window: bool,
    #[serde(default = "default_true")]
    pub show_compact_dots: bool,
}

impl Default for IslandPreferences {
    fn default() -> Self {
        Self {
            edge: IslandEdge::Top,
            offset_ratio: default_offset_ratio(),
            hover_delay_ms: default_hover_delay_ms(),
            auto_expand_on_failure: true,
            hide_main_window: false,
            show_compact_dots: true,
        }
    }
}

impl IslandPreferences {
    pub fn normalized(mut self) -> Self {
        self.offset_ratio = if self.offset_ratio.is_finite() {
            self.offset_ratio.clamp(0.0, 1.0)
        } else {
            default_offset_ratio()
        };
        self.hover_delay_ms = self.hover_delay_ms.min(1_000);
        // Dynamic Island is the always-docked primary mode; Settings/Jenkins windows coexist with it.
        self.hide_main_window = false;
        self
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
pub struct IslandPreferencesPatch {
    pub edge: Option<IslandEdge>,
    pub offset_ratio: Option<f64>,
    pub hover_delay_ms: Option<u64>,
    pub auto_expand_on_failure: Option<bool>,
    pub hide_main_window: Option<bool>,
    pub show_compact_dots: Option<bool>,
}

impl IslandPreferencesPatch {
    pub fn apply_to(self, current: &IslandPreferences) -> AppResult<IslandPreferences> {
        let mut next = current.clone();
        if let Some(edge) = self.edge {
            next.edge = edge;
        }
        if let Some(offset_ratio) = self.offset_ratio {
            if !offset_ratio.is_finite() || !(0.0..=1.0).contains(&offset_ratio) {
                return Err(AppError::bad_request(
                    "offset_ratio must be a finite number between 0.0 and 1.0",
                ));
            }
            next.offset_ratio = offset_ratio;
        }
        if let Some(hover_delay_ms) = self.hover_delay_ms {
            if hover_delay_ms > 1_000 {
                return Err(AppError::bad_request(
                    "hover_delay_ms must be between 0 and 1000",
                ));
            }
            next.hover_delay_ms = hover_delay_ms;
        }
        if let Some(auto_expand_on_failure) = self.auto_expand_on_failure {
            next.auto_expand_on_failure = auto_expand_on_failure;
        }
        let _ = self.hide_main_window;
        if let Some(show_compact_dots) = self.show_compact_dots {
            next.show_compact_dots = show_compact_dots;
        }
        Ok(next.normalized())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UiPreferencesSnapshot {
    pub theme: String,
    pub jenkins_enabled: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct PreferencesFile {
    #[serde(default = "version")]
    version: u32,
    #[serde(default = "default_theme")]
    theme: String,
    #[serde(default)]
    island: IslandPreferences,
    #[serde(default = "default_true")]
    jenkins_enabled: bool,
}

fn version() -> u32 {
    3
}
fn default_theme() -> String {
    "system".into()
}

#[derive(Debug, Clone)]
pub struct UiPreferencesStore {
    path: PathBuf,
}

impl UiPreferencesStore {
    pub fn new(data_dir: impl AsRef<Path>) -> Self {
        Self {
            path: expand_home(data_dir).join("ui-preferences.json"),
        }
    }

    fn load_file(&self) -> PreferencesFile {
        fs::read(&self.path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<PreferencesFile>(&bytes).ok())
            .map(|mut file| {
                if !matches!(file.theme.as_str(), "system" | "light" | "dark") {
                    file.theme = default_theme();
                }
                file.island = file.island.normalized();
                file
            })
            .unwrap_or_else(|| PreferencesFile {
                version: version(),
                theme: default_theme(),
                island: IslandPreferences::default(),
                jenkins_enabled: true,
            })
    }

    fn save_file(&self, file: &PreferencesFile) -> AppResult<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut encoded = serde_json::to_vec_pretty(file)?;
        encoded.push(b'\n');
        fs::write(&self.path, encoded)?;
        Ok(())
    }

    pub fn load_ui_preferences(&self) -> UiPreferencesSnapshot {
        let file = self.load_file();
        UiPreferencesSnapshot {
            theme: file.theme,
            jenkins_enabled: file.jenkins_enabled,
        }
    }

    pub fn load_theme(&self) -> String {
        self.load_file().theme
    }

    pub fn save_theme(&self, theme: &str) -> AppResult<()> {
        if !matches!(theme, "system" | "light" | "dark") {
            return Err(AppError::bad_request(
                "theme must be system, light, or dark",
            ));
        }
        let mut file = self.load_file();
        file.version = version();
        file.theme = theme.into();
        self.save_file(&file)
    }

    pub fn load_jenkins_enabled(&self) -> bool {
        self.load_file().jenkins_enabled
    }

    pub fn save_jenkins_enabled(&self, enabled: bool) -> AppResult<bool> {
        let mut file = self.load_file();
        file.version = version();
        file.jenkins_enabled = enabled;
        self.save_file(&file)?;
        Ok(enabled)
    }

    pub fn load_island(&self) -> IslandPreferences {
        self.load_file().island
    }

    pub fn save_island(&self, island: &IslandPreferences) -> AppResult<IslandPreferences> {
        let normalized = island.clone().normalized();
        let mut file = self.load_file();
        file.version = version();
        file.island = normalized.clone();
        self.save_file(&file)?;
        Ok(normalized)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn preserves_theme_island_and_jenkins_preferences_across_updates() {
        let directory = tempdir().unwrap();
        let store = UiPreferencesStore::new(directory.path());

        // Legacy v1 file with only theme still loads default island & jenkins settings.
        fs::write(
            directory.path().join("ui-preferences.json"),
            r#"{"version":1,"theme":"dark"}"#,
        )
        .unwrap();
        assert_eq!(store.load_theme(), "dark");
        assert_eq!(store.load_island(), IslandPreferences::default());
        assert!(store.load_jenkins_enabled());

        let updated = IslandPreferences {
            edge: IslandEdge::Right,
            offset_ratio: 0.25,
            hover_delay_ms: 150,
            auto_expand_on_failure: false,
            hide_main_window: true,
            show_compact_dots: true,
        };
        let expected = IslandPreferences {
            hide_main_window: false,
            ..updated.clone()
        };
        store.save_island(&updated).unwrap();
        assert_eq!(store.load_theme(), "dark");
        assert_eq!(store.load_island(), expected);

        store.save_jenkins_enabled(false).unwrap();
        assert!(!store.load_jenkins_enabled());

        store.save_theme("light").unwrap();
        assert_eq!(store.load_theme(), "light");
        assert_eq!(store.load_island(), expected);
        assert!(!store.load_jenkins_enabled());
    }

    #[test]
    fn validates_island_preference_patches() {
        let base = IslandPreferences::default();
        assert!(
            IslandPreferencesPatch {
                offset_ratio: Some(1.5),
                ..Default::default()
            }
            .apply_to(&base)
            .is_err()
        );
        assert!(
            IslandPreferencesPatch {
                hover_delay_ms: Some(1_500),
                ..Default::default()
            }
            .apply_to(&base)
            .is_err()
        );
        let patched = IslandPreferencesPatch {
            edge: Some(IslandEdge::Left),
            offset_ratio: Some(0.4),
            hover_delay_ms: Some(0),
            ..Default::default()
        }
        .apply_to(&base)
        .unwrap();
        assert_eq!(patched.edge, IslandEdge::Left);
        assert_eq!(patched.offset_ratio, 0.4);
        assert_eq!(patched.hover_delay_ms, 0);
        assert!(patched.auto_expand_on_failure);
        assert!(!patched.hide_main_window);
    }
}
