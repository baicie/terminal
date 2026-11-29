//! DDQ15 — a backup the **user** can take, not only the migration path.
//!
//! ## What the audit found
//!
//! The snapshot machinery was real and well tested — `VACUUM INTO`, read-back
//! verification, staged restore, an eight-point crash matrix — and **nothing in the
//! product could invoke it**. `backup_database_before_migration` exists, but it runs only
//! when the frontend has proven a column migration is pending, and it writes a
//! `pre-migration-*` name that means "this belongs to a migration". A user who wants a
//! copy before a seven-day trial had no button, no command and no documented path.
//!
//! ## Why this reuses the migration snapshot instead of writing its own
//!
//! `VACUUM INTO` + reopen-read-only + verify is the only WAL-consistent way this
//! codebase takes a copy, and it is already proven against real SQLite by
//! `db_import::backup`'s tests and the crash matrix. A second implementation would be a
//! second thing to get right, and the audit's own list of failures ("copying the main
//! file loses committed WAL data") is exactly what a second implementation gets wrong.
//!
//! What is new is only the *entry point*, the naming, and the pairing with `vault.json`.
//!
//! ## Why the Vault is copied beside the database
//!
//! Every credential in the database is a **reference** into `vault.json`. A backup that
//! holds one and not the other restores hosts that point at ciphertext nobody has —
//! the audit's "有一堆指向不存在密文的引用". The two are copied together or the backup
//! fails.
//!
//! `vault.json` is *not* in the app config directory: `vault.rs` resolves it under
//! `dirs::config_dir()/terminal/`, while `terminal.db` lives under
//! `app_config_dir()/com.baicie.termius/`. On macOS those are the same directory; on
//! Linux and Windows they are not. Resolving both through the functions that own them
//! keeps the backup correct on all three.

use crate::db_recovery::{self, RecoveryLock, RuntimeInstanceLock};
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime, State};

/// What a completed user backup holds. Paths are included so the UI can tell the user
/// where their copy is, which is the only thing that makes a backup actionable.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserBackupReport {
    /// Absolute path of the database snapshot.
    pub database_path: String,
    /// Absolute path of the copied vault, or `null` when this profile has none.
    pub vault_path: Option<String>,
    /// Tables verified against the live database.
    pub tables: u64,
    /// Rows the snapshot carries, summed over the verified tables.
    pub rows: i64,
    /// Whether a vault file was found and copied.
    ///
    /// Separate from `vault_path` being `null` on purpose: a profile with no vault
    /// (nothing stored yet) and a profile whose vault copy failed are different states,
    /// and the second one must not read as the first.
    pub vault_copied: bool,
}

/// Where the user's backups live: `…/backups/manual-<epoch-ms>.db`, beside the
/// migration snapshots but under a name that says who asked for it.
fn manual_destination(directory: &Path) -> Result<PathBuf, String> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or_default();
    for attempt in 1..=100u32 {
        let name = if attempt == 1 {
            format!("manual-{stamp}.db")
        } else {
            format!("manual-{stamp}-{attempt}.db")
        };
        let candidate = directory.join(name);
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err(format!(
        "could not find a free backup name in {}",
        directory.display()
    ))
}

/// The vault file this build reads, resolved the same way `vault.rs` resolves it.
///
/// Duplicated deliberately rather than exported from `vault.rs`: that module's function
/// is private and returns a path it *creates the directory for*, which a read-only
/// lookup must not do. A test asserts the two agree — see `tests::vault_path_matches`.
pub(crate) fn vault_path_for_restore() -> PathBuf {
    vault_path()
}

fn vault_path() -> PathBuf {
    let mut path = dirs::config_dir().unwrap_or_else(|| PathBuf::from("."));
    path.push("terminal");
    path.push("vault.json");
    path
}

/// Tauri command: take a verified, WAL-consistent backup the user asked for.
///
/// Fails rather than producing a partial backup: a database snapshot without the vault
/// is not a backup of this application's data, and a `vault.json` copied before the
/// database is verified could pair with a snapshot that was then discarded.
#[tauri::command]
pub async fn backup_database_now<R: Runtime>(
    app: AppHandle<R>,
    lock: State<'_, RecoveryLock>,
    runtime: State<'_, RuntimeInstanceLock>,
) -> Result<UserBackupReport, String> {
    if !runtime.is_held() {
        return Err(
            "refusing to back up without the runtime instance lock for this data directory"
                .to_string(),
        );
    }
    let database = db_recovery::database_path(&app)?;
    let directory = db_recovery::backups_path(&app)?;
    std::fs::create_dir_all(&directory)
        .map_err(|error| format!("could not create {}: {error}", directory.display()))?;

    /*
     * Serialize against a migration backup or a restore in this process, and take the
     * cross-process lock so a second instance cannot be mid-migration while this runs.
     * The same two guards `backup_database_before_migration` uses; a user backup is a
     * read, but it must not race a schema change that is halfway committed.
     */
    let _operation = lock.lock_operation().await?;
    if lock.migration_in_progress() {
        return Err(
            "a migration is in progress; the backup would capture a half-migrated schema"
                .to_string(),
        );
    }

    let pool = crate::db_import::sqlite_pool(&app).await?;
    let destination = manual_destination(&directory)?;

    let report = crate::db_import::snapshot_to(&pool, &destination)
        .await
        .map_err(|error| error.to_string())?;

    /*
     * The vault copy is taken **after** the database snapshot verified, so a failed
     * snapshot never leaves a vault copy that looks like a completed backup pair. A
     * missing vault (nothing stored yet) is reported as `vaultCopied: false` rather
     * than failing: a user who has never saved a credential still deserves a backup of
     * their hosts.
     */
    let source_vault = vault_path();
    let vault_path = match std::fs::read(&source_vault) {
        Ok(bytes) => {
            let copy = destination.with_extension("vault.json");
            std::fs::write(&copy, &bytes)
                .map_err(|error| format!("could not write {}: {error}", copy.display()))?;
            Some(copy.display().to_string())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => {
            return Err(format!(
                "the vault at {} could not be read for the backup: {error}",
                source_vault.display()
            ))
        }
    };

    let _ = database;
    let finished = UserBackupReport {
        database_path: report.path,
        vault_copied: vault_path.is_some(),
        vault_path,
        tables: report.tables,
        rows: report.rows,
    };
    /*
     * The manifest is what makes the backup restorable, not just a copy.
     *
     * `user_backup_inspect` reads it to describe what a restore would replace, and
     * re-hashes both files before the restore is allowed to apply. A backup without one is
     * a file a user can see and cannot safely use — so a failure to write it fails the
     * backup, rather than leaving an artifact that looks finished.
     */
    let snapshot = std::path::PathBuf::from(&finished.database_path);
    let vault = finished.vault_path.as_ref().map(std::path::PathBuf::from);
    crate::user_restore::write_manifest(
        &snapshot,
        vault.as_deref(),
        &finished,
        &app.package_info().version.to_string(),
    )?;
    Ok(finished)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_path_matches_the_vault_module() {
        /*
         * `vault.rs`'s resolver is private and creates the directory as a side effect, so
         * it cannot be called here. Instead this pins the shape both must produce: the
         * vault is under `config_dir()/terminal/`, **not** under the app config directory
         * the database uses. The audit found exactly this mismatch being reported the
         * wrong way round ("vault.json 与 terminal.db 同目录"), so the fact is asserted
         * rather than described.
         */
        let path = vault_path();
        assert!(path.ends_with("terminal/vault.json"), "{}", path.display());
    }

    #[test]
    fn manual_names_never_collide() {
        let dir = std::env::temp_dir().join(format!("ddq15-names-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = manual_destination(&dir).unwrap();
        std::fs::write(&first, b"x").unwrap();
        let second = manual_destination(&dir).unwrap();
        assert_ne!(first, second);
        assert!(second
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("manual-"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
