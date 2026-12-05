//! Atomic JSON Lines export for the logs view.
//!
//! The save path is never supplied by the WebView. `log_export_begin` opens the
//! native save dialog, creates a temporary file next to the chosen target, and
//! returns an opaque session id. Writes, commit and cancel address only that
//! session. This keeps the export narrow: there is no general filesystem
//! command and no broad fs scope.

use serde::Serialize;
use std::{
    collections::HashMap,
    ffi::OsString,
    fs::{self, File, OpenOptions},
    io::{self, Write},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;

const MAX_CHUNK_BYTES: usize = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 64 * 1024 * 1024;
const TEMP_MARKER: &str = ".terminal-log-tmp-";
const BACKUP_MARKER: &str = ".terminal-log-backup-";

#[derive(Default)]
pub struct LogExportState {
    sessions: Arc<Mutex<HashMap<String, StagedExport>>>,
}

struct StagedExport {
    target: PathBuf,
    temp: PathBuf,
    file: Option<File>,
    written: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogExportSessionInfo {
    session_id: String,
    path: String,
}

fn sibling_with_marker(target: &Path, marker: &str) -> Result<PathBuf, String> {
    let parent = target
        .parent()
        .ok_or_else(|| "the chosen export path has no parent directory".to_string())?;
    let name = target
        .file_name()
        .ok_or_else(|| "the chosen export path has no file name".to_string())?;
    let mut temp_name = OsString::from(".");
    temp_name.push(name);
    temp_name.push(marker);
    temp_name.push(Uuid::new_v4().simple().to_string());
    Ok(parent.join(temp_name))
}

fn stage_target(target: PathBuf) -> Result<StagedExport, String> {
    if !target.is_absolute() {
        return Err("the chosen export path is not absolute".to_string());
    }
    if target.is_dir() {
        return Err("the chosen export path is a directory".to_string());
    }
    let temp = sibling_with_marker(&target, TEMP_MARKER)?;
    let file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|error| format!("could not create the export temp file: {error}"))?;
    Ok(StagedExport {
        target,
        temp,
        file: Some(file),
        written: 0,
    })
}

fn write_staged(staged: &mut StagedExport, chunk: &[u8]) -> Result<usize, String> {
    if chunk.len() > MAX_CHUNK_BYTES {
        return Err("the export chunk is too large".to_string());
    }
    if staged.written + chunk.len() as u64 > MAX_TOTAL_BYTES {
        return Err("the log export is too large".to_string());
    }
    let file = staged
        .file
        .as_mut()
        .ok_or_else(|| "the export session is already closed".to_string())?;
    file.write_all(chunk)
        .map_err(|error| format!("could not write the export temp file: {error}"))?;
    staged.written += chunk.len() as u64;
    Ok(chunk.len())
}

fn remove_temp_quietly(path: &Path) {
    let _ = fs::remove_file(path);
}

fn finish_staged(mut staged: StagedExport) -> Result<PathBuf, String> {
    if staged.written == 0 {
        remove_temp_quietly(&staged.temp);
        return Err("the log export is empty".to_string());
    }
    let result = (|| {
        if let Some(mut file) = staged.file.take() {
            file.flush()
                .map_err(|error| format!("could not flush the export temp file: {error}"))?;
            file.sync_all()
                .map_err(|error| format!("could not sync the export temp file: {error}"))?;
        }
        commit_temp(&staged.temp, &staged.target, &StdExportFs).map(|()| staged.target.clone())
    })();
    if result.is_err() {
        remove_temp_quietly(&staged.temp);
    }
    result
}

fn cancel_staged(staged: StagedExport) {
    drop(staged.file);
    remove_temp_quietly(&staged.temp);
}

trait ExportFs {
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()>;
    fn remove_file(&self, path: &Path) -> io::Result<()>;
    fn exists(&self, path: &Path) -> bool;
    fn is_dir(&self, path: &Path) -> bool;
}

struct StdExportFs;

impl ExportFs for StdExportFs {
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        fs::rename(from, to)
    }

    fn remove_file(&self, path: &Path) -> io::Result<()> {
        fs::remove_file(path)
    }

    fn exists(&self, path: &Path) -> bool {
        path.exists()
    }

    fn is_dir(&self, path: &Path) -> bool {
        path.is_dir()
    }
}

fn is_replace_conflict(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::AlreadyExists | io::ErrorKind::PermissionDenied
    )
}

fn commit_temp(temp: &Path, target: &Path, fs: &dyn ExportFs) -> Result<(), String> {
    if fs.is_dir(target) {
        remove_temp_quietly(temp);
        return Err("the export target is a directory".to_string());
    }

    match fs.rename(temp, target) {
        Ok(()) => Ok(()),
        Err(error) if is_replace_conflict(&error) => promote_over_existing(temp, target, fs),
        Err(error) => {
            remove_temp_quietly(temp);
            Err(format!("could not replace the export target: {error}"))
        }
    }
}

fn promote_over_existing(temp: &Path, target: &Path, fs: &dyn ExportFs) -> Result<(), String> {
    let had_original = fs.exists(target);
    let backup = sibling_with_marker(target, BACKUP_MARKER)?;

    if had_original {
        fs.rename(target, &backup).map_err(|error| {
            remove_temp_quietly(temp);
            format!("could not move the existing export aside: {error}")
        })?;
    }

    match fs.rename(temp, target) {
        Ok(()) => {
            if had_original {
                if let Err(error) = fs.remove_file(&backup) {
                    eprintln!(
                        "log_export: target committed but the displaced original {} could not be removed: {error}",
                        backup.display()
                    );
                }
            }
            Ok(())
        }
        Err(promotion) => {
            remove_temp_quietly(temp);
            if !had_original {
                return Err(format!("could not create the export target: {promotion}"));
            }
            match fs.rename(&backup, target) {
                Ok(()) => Err(format!("could not replace the export target: {promotion}")),
                Err(restore) => Err(format!(
                    "could not replace the export target: {promotion}; the original could not be restored \
                     and is preserved at {}: {restore}",
                    backup.display()
                )),
            }
        }
    }
}

#[tauri::command]
pub async fn log_export_begin(
    app: AppHandle,
    state: State<'_, LogExportState>,
    default_name: String,
) -> Result<Option<LogExportSessionInfo>, String> {
    let suggested = Path::new(&default_name)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("terminal-logs.jsonl")
        .to_string();
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(suggested)
        .add_filter("JSON Lines", &["jsonl", "ndjson"])
        .save_file(move |path| {
            let _ = tx.send(path);
        });
    let picked = rx
        .await
        .map_err(|_| "the save dialog closed unexpectedly".to_string())?;
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let target = file_path
        .into_path()
        .map_err(|error| format!("could not resolve the chosen export path: {error}"))?;
    let staged = stage_target(target)?;
    let session_id = Uuid::new_v4().to_string();
    let path = staged.target.to_string_lossy().into_owned();
    let mut sessions = match state.sessions.lock() {
        Ok(sessions) => sessions,
        Err(_) => {
            remove_temp_quietly(&staged.temp);
            return Err("the export state is unavailable".to_string());
        }
    };
    sessions.insert(session_id.clone(), staged);
    Ok(Some(LogExportSessionInfo { session_id, path }))
}

#[tauri::command]
pub async fn log_export_write(
    state: State<'_, LogExportState>,
    session_id: String,
    chunk: String,
) -> Result<usize, String> {
    let sessions = Arc::clone(&state.sessions);
    tokio::task::spawn_blocking(move || {
        let mut sessions = sessions
            .lock()
            .map_err(|_| "the export state is unavailable".to_string())?;
        let staged = sessions
            .get_mut(&session_id)
            .ok_or_else(|| "unknown export session".to_string())?;
        write_staged(staged, chunk.as_bytes())
    })
    .await
    .map_err(|error| format!("the export write task failed: {error}"))?
}

#[tauri::command]
pub async fn log_export_finish(
    state: State<'_, LogExportState>,
    session_id: String,
) -> Result<String, String> {
    let sessions = Arc::clone(&state.sessions);
    tokio::task::spawn_blocking(move || {
        let staged = sessions
            .lock()
            .map_err(|_| "the export state is unavailable".to_string())?
            .remove(&session_id)
            .ok_or_else(|| "unknown export session".to_string())?;
        finish_staged(staged).map(|path| path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|error| format!("the export commit task failed: {error}"))?
}

#[tauri::command]
pub async fn log_export_cancel(
    state: State<'_, LogExportState>,
    session_id: String,
) -> Result<(), String> {
    let sessions = Arc::clone(&state.sessions);
    tokio::task::spawn_blocking(move || {
        let staged = sessions
            .lock()
            .map_err(|_| "the export state is unavailable".to_string())?
            .remove(&session_id);
        if let Some(staged) = staged {
            cancel_staged(staged);
        }
        Ok(())
    })
    .await
    .map_err(|error| format!("the export cancel task failed: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    struct FailingFs {
        fail_promotion: Cell<bool>,
    }

    impl ExportFs for FailingFs {
        fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
            if self.fail_promotion.get()
                && from
                    .file_name()
                    .and_then(|value| value.to_str())
                    .is_some_and(|name| name.contains(TEMP_MARKER))
            {
                return Err(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "injected promotion failure",
                ));
            }
            fs::rename(from, to)
        }

        fn remove_file(&self, path: &Path) -> io::Result<()> {
            fs::remove_file(path)
        }

        fn exists(&self, path: &Path) -> bool {
            path.exists()
        }

        fn is_dir(&self, path: &Path) -> bool {
            path.is_dir()
        }
    }

    fn read(path: &Path) -> String {
        fs::read_to_string(path).expect("read file")
    }

    #[test]
    fn finish_replaces_an_existing_target_and_removes_the_temp() {
        let dir = tempfile::tempdir().expect("tempdir");
        let target = dir.path().join("logs.jsonl");
        fs::write(&target, "old").expect("old target");
        let mut staged = stage_target(target.clone()).expect("stage");
        write_staged(&mut staged, b"{\"new\":true}\n").expect("write");
        let temp = staged.temp.clone();

        let committed = finish_staged(staged).expect("finish");

        assert_eq!(committed, target);
        assert_eq!(read(&target), "{\"new\":true}\n");
        assert!(!temp.exists());
    }

    #[test]
    fn cancel_removes_the_temp_and_leaves_the_original_hash_unchanged() {
        let dir = tempfile::tempdir().expect("tempdir");
        let target = dir.path().join("logs.jsonl");
        fs::write(&target, "original").expect("old target");
        let mut staged = stage_target(target.clone()).expect("stage");
        write_staged(&mut staged, b"new bytes").expect("write");
        let temp = staged.temp.clone();

        cancel_staged(staged);

        assert_eq!(read(&target), "original");
        assert!(!temp.exists());
    }

    #[test]
    fn promotion_failure_restores_the_original_and_removes_the_temp() {
        let dir = tempfile::tempdir().expect("tempdir");
        let target = dir.path().join("logs.jsonl");
        fs::write(&target, "original").expect("old target");
        let mut staged = stage_target(target.clone()).expect("stage");
        write_staged(&mut staged, b"partial").expect("temp bytes");
        let temp = staged.temp.clone();
        drop(staged.file.take());
        drop(staged);

        let fs = FailingFs {
            fail_promotion: Cell::new(true),
        };
        let result = commit_temp(&temp, &target, &fs);

        assert!(result.is_err(), "promotion was expected to fail");
        assert_eq!(read(&target), "original");
        assert!(!temp.exists());
    }

    #[test]
    fn a_crash_before_commit_leaves_the_temp_but_not_the_target_changed() {
        let dir = tempfile::tempdir().expect("tempdir");
        let target = dir.path().join("logs.jsonl");
        fs::write(&target, "original").expect("old target");
        let mut staged = stage_target(target.clone()).expect("stage");
        write_staged(&mut staged, b"not-committed").expect("write");
        let temp = staged.temp.clone();

        // Simulate process loss: close the file without finish/cancel.
        drop(staged.file.take());
        drop(staged);

        assert_eq!(read(&target), "original");
        assert!(temp.exists(), "the pre-crash temp file should remain");
        remove_temp_quietly(&temp);
    }
}
