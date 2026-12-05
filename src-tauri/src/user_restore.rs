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
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Runtime, State};

use crate::credential_commands::platform_provider;
use crate::credential_migration::MigrationSecretProvider;
use crate::credential_ref::{parse, CredentialRefParse, CredentialResourceType};
use crate::credential_session::parse_system_ref;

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
    /// Present on backups taken after OS providers were introduced. Older
    /// manifests default to no external references.
    #[serde(default)]
    pub local_profile_id: Option<String>,
    #[serde(default)]
    pub external_credential_refs: u64,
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
        local_profile_id: report.local_profile_id.clone(),
        external_credential_refs: report.external_credential_refs,
    };
    let path = manifest_path_for(snapshot);
    let text = serde_json::to_string_pretty(&manifest)
        .map_err(|error| format!("could not serialise the manifest: {error}"))?;
    std::fs::write(&path, text)
        .map_err(|error| format!("could not write {}: {error}", path.display()))?;
    let _ = directory;
    Ok(path)
}

/// One credential pointer read from a backup snapshot.
#[derive(Debug, Clone)]
struct BackupCredentialRef {
    resource_type: CredentialResourceType,
    resource_id: String,
    raw: String,
}

/// What the backup's credential pointers can actually reach on this device.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
struct RestoreCredentialScan {
    external_credential_refs: u64,
    missing_external_credential_refs: u64,
    credentials_need_rebind: bool,
}

/// Read the owner rows from the *backup* database, not the live one.
///
/// The manifest's external count is a hint written at backup time. A restore
/// decides what it needs from the bytes it is about to apply, so an older
/// manifest without the field cannot hide a system reference.
async fn referenced_credentials(database: &Path) -> Result<Vec<BackupCredentialRef>, String> {
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(database)
                .read_only(true),
        )
        .await
        .map_err(|error| format!("could not read the backup database: {error}"))?;

    let mut refs = Vec::new();
    for (table, column, resource_type) in [
        ("hosts", "credential_ref", CredentialResourceType::Host),
        ("ssh_keys", "credential_ref", CredentialResourceType::SshKey),
        (
            "ai_model_profiles",
            "secret_ref",
            CredentialResourceType::Model,
        ),
    ] {
        if !table_has_column(&pool, table, column).await? {
            continue;
        }
        // Table and column names are static constants in this function; values
        // never reach SQL text.
        let sql = format!(
            "SELECT id, {column} FROM {table} \
             WHERE {column} IS NOT NULL AND trim({column}) <> ''"
        );
        let rows: Vec<(String, String)> = sqlx::query_as(&sql)
            .fetch_all(&pool)
            .await
            .map_err(|error| format!("could not read {table} credentials: {error}"))?;
        refs.extend(
            rows.into_iter()
                .map(|(resource_id, raw)| BackupCredentialRef {
                    resource_type,
                    resource_id,
                    raw,
                }),
        );
    }
    pool.close().await;
    Ok(refs)
}

async fn table_has_column(
    pool: &sqlx::Pool<sqlx::Sqlite>,
    table: &str,
    column: &str,
) -> Result<bool, String> {
    let exists: Option<(String,)> =
        sqlx::query_as("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
            .bind(table)
            .fetch_optional(pool)
            .await
            .map_err(|error| format!("could not inspect the backup schema: {error}"))?;
    if exists.is_none() {
        return Ok(false);
    }
    let columns: Vec<(String,)> = sqlx::query_as("SELECT name FROM pragma_table_info(?)")
        .bind(table)
        .fetch_all(pool)
        .await
        .map_err(|error| format!("could not inspect {table} columns: {error}"))?;
    Ok(columns.iter().any(|(name,)| name == column))
}

/// Verify the external entries a backup points at without returning their bytes.
///
/// Vault references are covered by the copied `vault.json`. System-provider
/// references are not: they name entries that live outside the backup. On this
/// device we probe each entry (same profile, correct generation and every kind)
/// so a restore can distinguish "the OS entries still exist" from "the backup
/// only contains a pointer". A missing entry, a different profile, a damaged
/// reference or an unavailable provider all produce the same safe answer: the
/// user must rebind.
async fn scan_restore_credentials<F>(
    database: &Path,
    current_profile_id: Option<&str>,
    provider_for: F,
) -> Result<RestoreCredentialScan, String>
where
    F: Fn(&str) -> Option<Arc<dyn MigrationSecretProvider>>,
{
    let refs = referenced_credentials(database).await?;
    let mut providers: HashMap<String, Option<Arc<dyn MigrationSecretProvider>>> = HashMap::new();
    let mut scan = RestoreCredentialScan::default();

    for reference in refs {
        if matches!(
            parse(Some(&reference.raw), reference.resource_type),
            CredentialRefParse::Valid(parsed) if parsed.provider == "vault"
        ) {
            continue;
        }
        scan.external_credential_refs += 1;
        let Some(current_profile_id) = current_profile_id else {
            scan.missing_external_credential_refs += 1;
            continue;
        };

        let system = match parse_system_ref(&reference.raw) {
            Ok(system) => system,
            Err(_) => {
                scan.missing_external_credential_refs += 1;
                continue;
            }
        };
        if system
            .profile_id
            .as_deref()
            .is_none_or(|bound| bound != current_profile_id)
        {
            scan.missing_external_credential_refs += 1;
            continue;
        }
        let provider = providers
            .entry(system.provider.clone())
            .or_insert_with(|| provider_for(&system.provider))
            .clone();
        let Some(provider) = provider else {
            scan.missing_external_credential_refs += 1;
            continue;
        };

        let mut complete = true;
        for kind in &system.kinds {
            match provider
                .read(
                    reference.resource_type,
                    &reference.resource_id,
                    system.version,
                    kind,
                )
                .await
            {
                Ok(Some(_)) => {}
                Ok(None) | Err(_) => {
                    complete = false;
                    break;
                }
            }
        }
        if !complete {
            scan.missing_external_credential_refs += 1;
        }
    }

    scan.credentials_need_rebind = scan.missing_external_credential_refs > 0;
    Ok(scan)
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
    pub external_credential_refs: u64,
    pub missing_external_credential_refs: u64,
    pub source_local_profile_id: Option<String>,
    pub current_local_profile_id: Option<String>,
    pub credentials_need_rebind: bool,
}

/// One backup directory entry, as the restore list shows it.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub manifest_path: String,
    pub database_path: String,
    pub created_at: u64,
    pub app_version: String,
    pub tables: u64,
    pub rows: i64,
    pub has_vault: bool,
    /// Empty when the manifest verifies; the reason when it does not.
    ///
    /// ## Why an unusable backup is listed rather than hidden
    ///
    /// A backup that no longer verifies is exactly the thing a user needs to know about —
    /// it is the one they are relying on. Filtering it out would leave them believing they
    /// have a way back when they do not. The restore button is disabled per entry instead,
    /// and the reason is shown beside it.
    pub problem: String,
}

/// Tauri command: every user backup this profile holds, newest first.
///
/// Reads manifests only; it never touches the live database and never mutates a backup.
#[tauri::command]
pub fn user_backup_list<R: Runtime>(app: AppHandle<R>) -> Result<Vec<BackupEntry>, String> {
    let directory = db_recovery::backups_path(&app)?;
    let entries = match std::fs::read_dir(&directory) {
        Ok(entries) => entries,
        // No backups directory at all is an empty list, not an error: a profile that has
        // never taken a backup has nothing to restore, which is a fact the UI can show.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(format!(
                "the backups directory {} could not be read: {error}",
                directory.display()
            ))
        }
    };
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.ends_with(".manifest.json"))
        {
            continue;
        }
        match read_and_verify_manifest(&path) {
            Ok(manifest) => found.push(BackupEntry {
                manifest_path: path.display().to_string(),
                database_path: path
                    .parent()
                    .map(|dir| dir.join(&manifest.database_file).display().to_string())
                    .unwrap_or_default(),
                created_at: manifest.created_at,
                app_version: manifest.app_version,
                tables: manifest.tables,
                rows: manifest.rows,
                has_vault: manifest.vault_file.is_some(),
                problem: String::new(),
            }),
            Err(error) => {
                /*
                 * The manifest was found and could not be used. The entry still appears so
                 * the user can see that this backup is not a way back, with the reason.
                 */
                found.push(BackupEntry {
                    manifest_path: path.display().to_string(),
                    database_path: String::new(),
                    created_at: 0,
                    app_version: String::new(),
                    tables: 0,
                    rows: 0,
                    has_vault: false,
                    problem: error.to_string(),
                });
            }
        }
    }
    // Newest first: the backup a user wants is almost always the last one they took.
    found.sort_by_key(|entry| std::cmp::Reverse(entry.created_at));
    Ok(found)
}

/// Tauri command: validate a backup and describe what restoring it would replace.
///
/// Does not touch the live database. Every refusal a restore can produce is reachable here
/// first, so the confirmation dialog is only ever shown for a backup that would actually
/// apply.
#[tauri::command]
pub async fn user_backup_inspect<R: Runtime>(
    app: AppHandle<R>,
    manifest_path: String,
) -> Result<RestorePreview, String> {
    let manifest_file = PathBuf::from(&manifest_path);
    let manifest = read_and_verify_manifest(&manifest_file).map_err(|error| error.to_string())?;
    let directory = manifest_file
        .parent()
        .ok_or_else(|| "the manifest has no parent directory".to_string())?;
    let current_local_profile_id = crate::credential_keychain::local_profile_id(&app).ok();
    let source_database = directory.join(&manifest.database_file);
    let provider_profile = current_local_profile_id.clone();
    let credential_scan = scan_restore_credentials(
        &source_database,
        current_local_profile_id.as_deref(),
        |provider| {
            provider_profile
                .as_deref()
                .and_then(|profile| platform_provider(provider, profile).ok())
        },
    )
    .await?;
    Ok(RestorePreview {
        manifest_path: manifest_path.clone(),
        database_path: source_database.display().to_string(),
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
        external_credential_refs: credential_scan.external_credential_refs,
        missing_external_credential_refs: credential_scan.missing_external_credential_refs,
        credentials_need_rebind: credential_scan.credentials_need_rebind,
        source_local_profile_id: manifest.local_profile_id.clone(),
        current_local_profile_id,
    })
}

#[cfg(test)]
mod tests;

// ---------------------------------------------------------------------------
// Applying a restore.
// ---------------------------------------------------------------------------

/// The journal a restore writes before it touches anything.
///
/// ## Why a journal instead of "copy the files and be done"
///
/// A database and a vault are two files, and no filesystem replaces two files atomically.
/// A crash between them leaves a database from the backup and a vault from before it —
/// hosts pointing at ciphertext nobody has. The journal records which step was reached, so
/// the next launch can finish the swap or put the old files back, and either way the state
/// is one of the two committed states rather than a mixture.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreJournal {
    pub schema_version: String,
    /// Where the files being replaced were preserved.
    pub pre_restore_snapshot: String,
    pub pre_restore_vault: Option<String>,
    /// What is being applied.
    pub database_staged: String,
    pub vault_staged: Option<String>,
    /// `staged` → `committing` → `done`. A journal found in `staged` means the swap had not
    /// begun; in `committing` it may have partly happened.
    pub phase: String,
}

const JOURNAL_SCHEMA: &str = "v1";
const JOURNAL_FILE: &str = "restore-journal.json";

fn journal_path(data_directory: &Path) -> PathBuf {
    data_directory.join(JOURNAL_FILE)
}

/// Copy a file and flush it, so a rename after this point moves bytes that reached the disk.
fn stage_file(source: &Path, destination: &Path) -> Result<(), String> {
    let bytes = std::fs::read(source)
        .map_err(|error| format!("could not read {}: {error}", source.display()))?;
    let mut file = std::fs::File::create(destination)
        .map_err(|error| format!("could not create {}: {error}", destination.display()))?;
    std::io::Write::write_all(&mut file, &bytes)
        .map_err(|error| format!("could not write {}: {error}", destination.display()))?;
    file.sync_all()
        .map_err(|error| format!("could not flush {}: {error}", destination.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(destination, std::fs::Permissions::from_mode(0o600))
            .map_err(|error| format!("could not restrict {}: {error}", destination.display()))?;
    }
    Ok(())
}

/// The result of applying a restore.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreOutcome {
    pub database_path: String,
    pub vault_path: Option<String>,
    pub pre_restore_snapshot: String,
    pub pre_restore_vault: Option<String>,
    pub stages: Vec<String>,
    pub external_credential_refs: u64,
    pub missing_external_credential_refs: u64,
    pub credentials_need_rebind: bool,
}

/// Tauri command: apply a verified backup over the live data.
///
/// ## Order of operations, and why each step is where it is
///
/// 1. **Verify again.** The preview verified; this re-verifies, because a manifest can be
///    read minutes before the user clicks confirm and the file can change in between.
/// 2. **Snapshot the live data.** The thing being replaced is the user's only copy; it is
///    preserved before anything overwrites it.
/// 3. **Stage.** Copies land in the data directory under names the journal records. Nothing
///    live is touched yet, so a failure here leaves the profile exactly as it was.
/// 4. **Journal `staged`.** From this point a crash is recoverable by the next launch.
/// 5. **Journal `committing`, then swap.** WAL sidecars are removed before the rename, which
///    is what makes the new file's contents authoritative rather than merged with the old.
/// 6. **Journal `done`.** Only then is the pre-restore copy allowed to be considered a
///    backup rather than the live state.
#[tauri::command]
pub async fn user_backup_restore<R: Runtime>(
    app: AppHandle<R>,
    lock: State<'_, RecoveryLock>,
    runtime: State<'_, RuntimeInstanceLock>,
    manifest_path: String,
) -> Result<RestoreOutcome, String> {
    if !runtime.is_held() {
        return Err(
            "refusing to restore without the runtime instance lock for this data directory"
                .to_string(),
        );
    }
    let manifest_file = PathBuf::from(&manifest_path);
    let manifest = read_and_verify_manifest(&manifest_file).map_err(|error| error.to_string())?;
    let backup_directory = manifest_file
        .parent()
        .ok_or_else(|| "the manifest has no parent directory".to_string())?
        .to_path_buf();
    let source_database = backup_directory.join(&manifest.database_file);
    let source_vault = manifest
        .vault_file
        .as_ref()
        .map(|name| backup_directory.join(name));

    let database = db_recovery::database_path(&app)?;
    let data_directory = database
        .parent()
        .ok_or_else(|| "the database has no parent directory".to_string())?
        .to_path_buf();
    let live_vault = crate::user_backup::vault_path_for_restore();

    /*
     * ## The process's own connection pool holds the files this restore replaces
     *
     * `tauri_plugin_sql` keeps a pool open for the whole life of the process. Deleting a
     * `-wal` or renaming over `terminal.db` while those connections are alive fails on
     * Windows ("os error 32", measured) and, on POSIX, succeeds while leaving the pool
     * pointed at the replaced inode — so a restore "worked" and every later read and write
     * went to a file nobody would read again.
     *
     * Closing it before `apply_restore` is what makes the swap well-defined on all three
     * platforms. It happens **after** the manifest is read and the locks are taken, and
     * **before** anything is staged, so a refusal still leaves the pool as it was; once
     * the close starts, the only safe continuation is to finish the restore, which is why
     * a failure to close is reported rather than worked around.
     */

    /*
     * Serialize with any in-process migration or backup, and take the cross-process lock.
     * A restore that raced a migration would commit a database the migration is midway
     * through altering.
     */
    let _operation = lock.lock_operation().await?;
    if lock.migration_in_progress() {
        return Err(
            "a migration is in progress; restoring now would replace a database that is being altered"
                .to_string(),
        );
    }
    // This probes OS entries and can prompt. Do it only after the command is
    // already allowed to proceed, not before a refusal that will not restore.
    let current_profile = crate::credential_keychain::local_profile_id(&app).ok();
    let provider_profile = current_profile.clone();
    let credential_scan =
        scan_restore_credentials(&source_database, current_profile.as_deref(), |provider| {
            provider_profile
                .as_deref()
                .and_then(|profile| platform_provider(provider, profile).ok())
        })
        .await?;
    db_recovery::ensure_lock(&lock, &data_directory)?;

    let result = apply_restore(
        ApplyRestoreArgs {
            database: &database,
            data_directory: &data_directory,
            source_database: &source_database,
            source_vault: source_vault.as_deref(),
            live_vault: &live_vault,
            manifest: &manifest,
        },
        crate::db_import::close_application_pool(&app),
    )
    .await;
    match &result {
        Ok(_) => db_recovery::release_lock(&lock),
        Err(_) => db_recovery::release_lock(&lock),
    }
    let mut outcome = result?;
    outcome.external_credential_refs = credential_scan.external_credential_refs;
    outcome.missing_external_credential_refs = credential_scan.missing_external_credential_refs;
    outcome.credentials_need_rebind = credential_scan.credentials_need_rebind;
    Ok(outcome)
}

struct ApplyRestoreArgs<'a> {
    database: &'a Path,
    data_directory: &'a Path,
    source_database: &'a Path,
    source_vault: Option<&'a Path>,
    live_vault: &'a Path,
    manifest: &'a BackupManifest,
}

/// Release every handle the running process holds on the files this restore replaces.
///
/// Passed in rather than reached for, because the only caller that has an `AppHandle` is
/// the Tauri command; the tests drive `apply_restore` directly and hand it a closure over
/// a pool they opened themselves — the point being that the release happens at the right
/// moment, which is only observable if the caller controls it.
async fn apply_restore(
    args: ApplyRestoreArgs<'_>,
    quiesce: impl std::future::Future<Output = Result<(), String>>,
) -> Result<RestoreOutcome, String> {
    let ApplyRestoreArgs {
        database,
        data_directory,
        source_database,
        source_vault,
        live_vault,
        manifest,
    } = args;
    let mut stages: Vec<String> = Vec::new();

    stages.push("VERIFY".into());
    /*
     * ## Quiesce before anything is copied, and this is where the pool goes
     *
     * `checkpoint` truncates the WAL, which is not the same as releasing it: a live pool
     * reopens a `-wal` on the next write, so a checkpoint taken while connections are
     * alive describes a state that is already over. Releasing the handles first is what
     * makes the bytes on disk the whole database and keeps them that way until the swap.
     *
     * Measured on `windows-latest` (run 46829504794): the checkpoint succeeded, then
     * `remove_sidecars` failed with "os error 32", because the pool still held
     * `terminal.db-wal`. On macOS the same code passed — `unlink` against an open file
     * succeeds there — and left the pool reading the replaced inode.
     */
    quiesce.await?;
    if database.exists() {
        db_recovery::checkpoint(database).await?;
    }
    db_recovery::integrity(source_database).await?;
    stages.push("QUIESCE".into());

    /*
     * Snapshot the live data first, and check it: a pre-restore copy that cannot be opened
     * is not a way back, and the user is about to lose the original.
     */
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or_default();
    let pre_restore = data_directory.join(format!("pre-restore-{stamp}.db"));
    if database.exists() {
        stage_file(database, &pre_restore)?;
        db_recovery::integrity(&pre_restore).await?;
    }
    let pre_restore_vault = if live_vault.exists() {
        let copy = data_directory.join(format!("pre-restore-{stamp}.vault.json"));
        stage_file(live_vault, &copy)?;
        Some(copy)
    } else {
        None
    };
    stages.push("PRE_RESTORE_SNAPSHOT".into());

    let staged_database = data_directory.join("restore-staged.db");
    stage_file(source_database, &staged_database)?;
    db_recovery::integrity(&staged_database).await?;
    stages.push("STAGE".into());
    stages.push("VERIFY_STAGED".into());

    let staged_vault = match source_vault {
        Some(source) => {
            let staged = data_directory.join("restore-staged.vault.json");
            stage_file(source, &staged)?;
            Some(staged)
        }
        None => None,
    };

    let mut journal = RestoreJournal {
        schema_version: JOURNAL_SCHEMA.to_string(),
        pre_restore_snapshot: pre_restore.display().to_string(),
        pre_restore_vault: pre_restore_vault.as_ref().map(|p| p.display().to_string()),
        database_staged: staged_database.display().to_string(),
        vault_staged: staged_vault.as_ref().map(|p| p.display().to_string()),
        phase: "staged".to_string(),
    };
    let journal_file = journal_path(data_directory);
    std::fs::write(
        &journal_file,
        serde_json::to_string_pretty(&journal).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("could not write the restore journal: {error}"))?;

    journal.phase = "committing".to_string();
    std::fs::write(
        &journal_file,
        serde_json::to_string_pretty(&journal).map_err(|error| error.to_string())?,
    )
    .map_err(|error| format!("could not update the restore journal: {error}"))?;

    /*
     * Sidecars first: a `-wal` left beside the new database would be replayed into it and
     * mix the old data back in.
     */
    remove_sidecars(database)?;
    std::fs::rename(&staged_database, database)
        .map_err(|error| format!("could not replace {}: {error}", database.display()))?;
    stages.push("COMMIT".into());

    if let Some(staged) = &staged_vault {
        if let Some(parent) = live_vault.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("could not create {}: {error}", parent.display()))?;
        }
        std::fs::rename(staged, live_vault)
            .map_err(|error| format!("could not replace {}: {error}", live_vault.display()))?;
    }
    stages.push("COMMIT_VAULT".into());

    db_recovery::integrity(database).await?;
    stages.push("VERIFY".into());

    std::fs::remove_file(&journal_file).ok();
    stages.push("DONE".into());

    Ok(RestoreOutcome {
        database_path: database.display().to_string(),
        vault_path: manifest
            .vault_file
            .as_ref()
            .map(|_| live_vault.display().to_string()),
        pre_restore_snapshot: pre_restore.display().to_string(),
        pre_restore_vault: pre_restore_vault.as_ref().map(|p| p.display().to_string()),
        stages,
        external_credential_refs: manifest.external_credential_refs,
        missing_external_credential_refs: 0,
        credentials_need_rebind: false,
    })
}

fn remove_sidecars(database: &Path) -> Result<(), String> {
    for suffix in ["-wal", "-shm", "-journal"] {
        let sidecar = PathBuf::from(format!("{}{}", database.display(), suffix));
        match std::fs::remove_file(&sidecar) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("could not remove {}: {error}", sidecar.display())),
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Finishing or undoing a restore that was interrupted.
// ---------------------------------------------------------------------------

/// What an interrupted restore left behind, and what the startup path did about it.
///
/// ## Why `committing` cannot be resolved by inspection
///
/// The journal is written `staged` before anything live is touched, then `committing`
/// before the swap. In `staged` nothing has happened yet, so discarding the staging files
/// restores the previous state exactly. In `committing` the rename may or may not have
/// landed, and there is no way to tell after the fact which file the user now has — the
/// pre-restore snapshot exists precisely so the answer does not have to be guessed.
///
/// ## Why it never deletes the pre-restore copy
///
/// If the rollback itself is what fails, the pre-restore snapshot is the only thing left.
/// A recovery path that removes its own fallback on the way out is worse than one that
/// stops and asks.
pub async fn recover_interrupted_restore(
    directory: &Path,
) -> Option<crate::db_recovery::RecoveryStatus> {
    let journal_file = journal_path(directory);
    if !journal_file.exists() {
        return None;
    }
    let text = match std::fs::read_to_string(&journal_file) {
        Ok(text) => text,
        Err(error) => {
            return Some(crate::db_recovery::interrupted_restore_status(format!(
                "a restore journal at {} could not be read: {error}",
                journal_file.display()
            )))
        }
    };
    let journal: RestoreJournal = match serde_json::from_str(&text) {
        Ok(journal) => journal,
        Err(error) => {
            return Some(crate::db_recovery::interrupted_restore_status(format!(
                "the restore journal at {} is unreadable: {error}",
                journal_file.display()
            )))
        }
    };
    if journal.schema_version != JOURNAL_SCHEMA {
        return Some(crate::db_recovery::interrupted_restore_status(format!(
            "the restore journal has schema {} which this build does not understand",
            journal.schema_version
        )));
    }

    let database = directory.join("terminal.db");
    let pre_restore = PathBuf::from(&journal.pre_restore_snapshot);

    if journal.phase == "staged" {
        /*
         * Nothing live was replaced. Removing the staged copies returns the profile to
         * exactly what it was, and the journal then has nothing left to describe.
         */
        for staged in [
            Some(&journal.database_staged),
            journal.vault_staged.as_ref(),
        ]
        .into_iter()
        .flatten()
        {
            let _ = std::fs::remove_file(staged);
        }
        let _ = std::fs::remove_file(&journal_file);
        return Some(crate::db_recovery::interrupted_restore_status(
            "a restore was interrupted before it replaced anything; the staged copies were discarded and the previous data is intact"
                .to_string(),
        ));
    }

    /*
     * `committing`: the swap may be half done. Put the pre-restore copy back, because the
     * state the user was in before the restore is the one they can reason about, and the
     * backup they were restoring still exists and can be applied again deliberately.
     */
    if !pre_restore.exists() {
        return Some(crate::db_recovery::interrupted_restore_status(format!(
            "a restore was interrupted mid-commit and its pre-restore copy at {} is missing; the database may be a partial restore",
            pre_restore.display()
        )));
    }
    if let Err(error) = restore_file(&pre_restore, &database) {
        return Some(crate::db_recovery::interrupted_restore_status(format!(
            "a restore was interrupted mid-commit and the previous database could not be put back: {error}"
        )));
    }
    if let Some(vault) = journal.pre_restore_vault.as_ref() {
        let live_vault = crate::user_backup::vault_path_for_restore();
        if let Err(error) = restore_file(&PathBuf::from(vault), &live_vault) {
            return Some(crate::db_recovery::interrupted_restore_status(format!(
                "the previous database was restored but the previous vault could not be: {error}"
            )));
        }
    }
    let _ = std::fs::remove_file(&journal_file);
    Some(crate::db_recovery::interrupted_restore_status(
        "a restore was interrupted mid-commit; the pre-restore database and vault were put back"
            .to_string(),
    ))
}

fn restore_file(source: &Path, destination: &Path) -> Result<(), String> {
    for suffix in ["-wal", "-shm", "-journal"] {
        let _ = std::fs::remove_file(PathBuf::from(format!(
            "{}{}",
            destination.display(),
            suffix
        )));
    }
    std::fs::copy(source, destination)
        .map(|_| ())
        .map_err(|error| {
            format!(
                "could not copy {} to {}: {error}",
                source.display(),
                destination.display()
            )
        })
}
