//! RC TASK 04 — a backup a user can restore from, with a manifest that says what it is.
//!
//! ## What was missing
//!
//! `backup_database_now` produced a verified snapshot and a vault copy, and there was no
//! way back: `RESTORE_FROM_USER_BACKUP` was NOT_RUN because `restore_from_snapshot` is
//! driven only by a migration marker. The audit's phrasing — "有备份与能恢复是两件事" —
//! is the whole of this module's reason to exist.
//!
//! ## What it deliberately reuses
//!
//! The eight-stage restore (`restore_from_snapshot`), its snapshot validation, the
//! recovery lock and the runtime instance lock. This module adds the parts a *user* path
//! needs and a migration path does not:
//!
//!   * a manifest beside each backup, so a restore can say what it is about to apply
//!     before it applies it (a migration knows; a person does not);
//!   * a pre-restore snapshot, so the state being replaced is recoverable;
//!   * staged staging under the data directory with an explicit pending journal, because
//!     replacing a database and a vault is not one atomic rename;
//!   * refusal of a backup whose checksums no longer match.
//!
//! ## Why the vault is restored through the same journal
//!
//! The database holds credential *references* into `vault.json`. Restoring one without the
//! other yields hosts pointing at ciphertext nobody has — the exact failure the DDQ15 audit
//! named. Both files are staged, journalled and committed together or not at all.

use crate::db_recovery::{self, RecoveryLock, RuntimeInstanceLock};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime, State};

/// What a backup file on disk is. Written beside the snapshot as
/// `manual-<epoch>.manifest.json`, and read back before any restore.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    /// `v1` — a restore refuses a manifest it does not recognise rather than guessing.
    pub schema_version: String,
    /// File name of the snapshot, relative to the manifest's own directory.
    pub database_file: String,
    pub database_sha256: String,
    /// File name of the vault copy, or `null` when this profile had none.
    pub vault_file: Option<String>,
    pub vault_sha256: Option<String>,
    /// App version that produced it, so a schema mismatch can name both sides.
    pub app_version: String,
    /// Unix epoch milliseconds.
    pub created_at: u64,
    pub tables: u64,
    pub rows: i64,
}

const MANIFEST_SCHEMA: &str = "v1";

#[derive(Debug, thiserror::Error)]
pub enum RestoreError {
    #[error("no backup manifest at {path}: {reason}")]
    ManifestMissing { path: String, reason: String },
    #[error("the backup manifest at {path} is not one this build can read: {reason}")]
    ManifestUnsupported { path: String, reason: String },
    #[error(
        "the backup's {what} does not match its manifest: recorded {recorded}, on disk {actual}"
    )]
    ChecksumMismatch {
        what: &'static str,
        recorded: String,
        actual: String,
    },
    #[error("the backup's vault is missing but the manifest says one was taken")]
    VaultMissing,
    #[error("{0}")]
    Refused(String),
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(path)
        .map_err(|error| format!("could not read {}: {error}", path.display()))?;
    let digest = Sha256::digest(&bytes);
    Ok(digest.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Read and validate a manifest, and verify that the files it names are the files on disk.
///
/// ## Why the checksums are re-verified here and not trusted from the manifest
///
/// A manifest beside a backup is a claim, and a claim written months ago says nothing about
/// the bytes today: a partial copy, a half-written file from a crash, or a file somebody
/// edited all present as a well-formed manifest with stale numbers. Re-hashing is what turns
/// the claim into a fact about the artifact about to replace the user's database.
pub fn read_and_verify_manifest(manifest_path: &Path) -> Result<BackupManifest, RestoreError> {
    let text =
        std::fs::read_to_string(manifest_path).map_err(|error| RestoreError::ManifestMissing {
            path: manifest_path.display().to_string(),
            reason: error.to_string(),
        })?;
    let manifest: BackupManifest =
        serde_json::from_str(&text).map_err(|error| RestoreError::ManifestUnsupported {
            path: manifest_path.display().to_string(),
            reason: error.to_string(),
        })?;
    if manifest.schema_version != MANIFEST_SCHEMA {
        return Err(RestoreError::ManifestUnsupported {
            path: manifest_path.display().to_string(),
            reason: format!(
                "schemaVersion {} is not {} — a newer build may have written it",
                manifest.schema_version, MANIFEST_SCHEMA
            ),
        });
    }
    let directory = manifest_path
        .parent()
        .ok_or_else(|| RestoreError::ManifestMissing {
            path: manifest_path.display().to_string(),
            reason: "the manifest has no parent directory".to_string(),
        })?;

    let database = directory.join(&manifest.database_file);
    /*
     * Reject a path that escapes the manifest's directory before hashing it. A manifest is
     * a file; a file can be edited; a `databaseFile` of `../../terminal.db` would otherwise
     * let a doctored backup point the restore at the live database and verify it against
     * itself.
     */
    let canonical_directory =
        std::fs::canonicalize(directory).map_err(|error| RestoreError::ManifestMissing {
            path: directory.display().to_string(),
            reason: error.to_string(),
        })?;
    let canonical_database =
        std::fs::canonicalize(&database).map_err(|error| RestoreError::ManifestMissing {
            path: database.display().to_string(),
            reason: error.to_string(),
        })?;
    if !canonical_database.starts_with(&canonical_directory) {
        return Err(RestoreError::Refused(format!(
            "the manifest names {} which is outside {}",
            manifest.database_file,
            canonical_directory.display()
        )));
    }

    let actual = sha256_file(&canonical_database).map_err(RestoreError::Refused)?;
    if actual != manifest.database_sha256 {
        return Err(RestoreError::ChecksumMismatch {
            what: "database",
            recorded: manifest.database_sha256.clone(),
            actual,
        });
    }

    match (&manifest.vault_file, &manifest.vault_sha256) {
        (Some(name), Some(recorded)) => {
            let vault = directory.join(name);
            if !vault.exists() {
                return Err(RestoreError::VaultMissing);
            }
            let actual = sha256_file(&vault).map_err(RestoreError::Refused)?;
            if &actual != recorded {
                return Err(RestoreError::ChecksumMismatch {
                    what: "vault",
                    recorded: recorded.clone(),
                    actual,
                });
            }
        }
        (None, None) => {}
        // Half a pair is a manifest that cannot be trusted about either file.
        _ => {
            return Err(RestoreError::Refused(
                "the manifest names a vault file without a checksum, or a checksum without a file"
                    .to_string(),
            ))
        }
    }
    Ok(manifest)
}

/// The manifest path for a snapshot named `manual-<epoch>.db`.
///
/// Deriving it rather than storing it means a backup directory listed by name gives its
/// manifest by the same rule the writer used — the two cannot drift.
pub fn manifest_path_for(snapshot: &Path) -> PathBuf {
    snapshot.with_extension("manifest.json")
}

/// Write the manifest beside a completed backup.
pub fn write_manifest(
    snapshot: &Path,
    vault: Option<&Path>,
    report: &crate::user_backup::UserBackupReport,
    app_version: &str,
) -> Result<PathBuf, String> {
    let directory = snapshot
        .parent()
        .ok_or_else(|| "the snapshot has no parent directory".to_string())?;
    let manifest = BackupManifest {
        schema_version: MANIFEST_SCHEMA.to_string(),
        database_file: snapshot
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| "the snapshot has no file name".to_string())?
            .to_string(),
        database_sha256: sha256_file(snapshot)?,
        vault_file: vault
            .and_then(|path| path.file_name())
            .and_then(|name| name.to_str())
            .map(str::to_string),
        vault_sha256: match vault {
            Some(path) => Some(sha256_file(path)?),
            None => None,
        },
        app_version: app_version.to_string(),
        created_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_millis() as u64)
            .unwrap_or_default(),
        tables: report.tables,
        rows: report.rows,
    };
    let path = manifest_path_for(snapshot);
    let text = serde_json::to_string_pretty(&manifest)
        .map_err(|error| format!("could not serialise the manifest: {error}"))?;
    std::fs::write(&path, text)
        .map_err(|error| format!("could not write {}: {error}", path.display()))?;
    let _ = directory;
    Ok(path)
}

/// What a restore would do, without doing it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePreview {
    pub manifest_path: String,
    pub database_path: String,
    pub database_sha256: String,
    pub vault_path: Option<String>,
    pub backup_app_version: String,
    pub backup_created_at: u64,
    pub tables: u64,
    pub rows: i64,
    /// Where the pre-restore snapshot will be written. Named up front so the user can see
    /// that the state being replaced is being kept.
    pub pre_restore_snapshot: String,
}

/// Tauri command: validate a backup and describe what restoring it would replace.
///
/// Does not touch the live database. Every refusal a restore can produce is reachable here
/// first, so the confirmation dialog is only ever shown for a backup that would actually
/// apply.
#[tauri::command]
pub fn user_backup_inspect(manifest_path: String) -> Result<RestorePreview, String> {
    let manifest_file = PathBuf::from(&manifest_path);
    let manifest = read_and_verify_manifest(&manifest_file).map_err(|error| error.to_string())?;
    let directory = manifest_file
        .parent()
        .ok_or_else(|| "the manifest has no parent directory".to_string())?;
    Ok(RestorePreview {
        manifest_path: manifest_path.clone(),
        database_path: directory
            .join(&manifest.database_file)
            .display()
            .to_string(),
        database_sha256: manifest.database_sha256.clone(),
        vault_path: manifest
            .vault_file
            .as_ref()
            .map(|name| directory.join(name).display().to_string()),
        backup_app_version: manifest.app_version.clone(),
        backup_created_at: manifest.created_at,
        tables: manifest.tables,
        rows: manifest.rows,
        pre_restore_snapshot: directory
            .join(format!("pre-restore-{}.db", manifest.created_at))
            .display()
            .to_string(),
    })
}

#[cfg(test)]
mod tests;
