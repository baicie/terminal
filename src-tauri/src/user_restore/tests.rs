//! RC TASK 04 — the manifest gates a restore, tested against real files.
//!
//! ## What these cases are for
//!
//! Every one of them is a way a backup can look fine and not be: a checksum that describes
//! an older copy, a vault that was never written, a path that points somewhere else. The
//! restore path must refuse each **before** replacing anything, because the thing it
//! replaces is the user's only copy.
//!
//! Every assertion reads the bytes back. "The function returned an error" is not evidence
//! that it refused for the stated reason.

use super::*;
use std::path::PathBuf;

use async_trait::async_trait;
use zeroize::Zeroizing;

use crate::credential_migration::SecretValue;

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("rc-task04-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("scratch directory");
    dir
}

/// A snapshot + vault + manifest that verify, as `backup_database_now` would leave them.
fn write_valid_backup(dir: &Path) -> PathBuf {
    let database = dir.join("manual-1.db");
    std::fs::write(&database, b"SQLite format 3\0 pretend this is a database").expect("snapshot");
    let vault = dir.join("manual-1.vault.json");
    std::fs::write(&vault, br#"{"entries":{}}"#).expect("vault");

    let manifest = BackupManifest {
        schema_version: MANIFEST_SCHEMA.to_string(),
        database_file: "manual-1.db".to_string(),
        database_sha256: sha256_file(&database).expect("hash"),
        vault_file: Some("manual-1.vault.json".to_string()),
        vault_sha256: Some(sha256_file(&vault).expect("hash")),
        app_version: "0.0.1-dev.2".to_string(),
        created_at: 1_700_000_000_000,
        tables: 12,
        rows: 340,
        local_profile_id: Some("00000000-0000-0000-0000-000000000001".into()),
        external_credential_refs: 0,
    };
    let path = manifest_path_for(&database);
    std::fs::write(
        &path,
        serde_json::to_string_pretty(&manifest).expect("json"),
    )
    .expect("manifest");
    path
}

fn read_manifest(path: &Path) -> BackupManifest {
    serde_json::from_str(&std::fs::read_to_string(path).expect("manifest text")).expect("json")
}

fn write_manifest_json(path: &Path, manifest: &BackupManifest) {
    std::fs::write(path, serde_json::to_string_pretty(manifest).expect("json")).expect("write");
}

fn system_ref(profile: &str, version: u64, kinds: &[&str]) -> String {
    serde_json::json!({
        "formatVersion": 2,
        "kinds": kinds,
        "profileId": profile,
        "provider": "system-keychain",
        "version": version,
    })
    .to_string()
}

#[derive(Default)]
struct FakeProvider {
    values: std::sync::Mutex<std::collections::HashMap<(String, String, u64, String), String>>,
}

impl FakeProvider {
    fn insert(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
        value: &str,
    ) {
        self.values.lock().expect("lock").insert(
            (
                resource_type.as_str().to_string(),
                resource_id.to_string(),
                version,
                kind.to_string(),
            ),
            value.to_string(),
        );
    }
}

#[async_trait]
impl MigrationSecretProvider for FakeProvider {
    fn provider_id(&self) -> &str {
        "system-keychain"
    }

    async fn read(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
    ) -> Result<Option<SecretValue>, String> {
        Ok(self
            .values
            .lock()
            .expect("lock")
            .get(&(
                resource_type.as_str().to_string(),
                resource_id.to_string(),
                version,
                kind.to_string(),
            ))
            .map(|value| Zeroizing::new(value.clone())))
    }

    async fn write(
        &self,
        _resource_type: CredentialResourceType,
        _resource_id: &str,
        _version: u64,
        _kind: &str,
        _value: &SecretValue,
    ) -> Result<(), String> {
        Ok(())
    }

    async fn remove(
        &self,
        _resource_type: CredentialResourceType,
        _resource_id: &str,
        _version: u64,
        _kind: &str,
    ) -> Result<(), String> {
        Ok(())
    }
}

async fn backup_database_with_refs(
    name: &str,
    hosts: &[(&str, &str)],
    keys: &[(&str, &str)],
    models: &[(&str, &str)],
) -> PathBuf {
    let directory = scratch(name);
    let path = directory.join("terminal.db");
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(&path)
                .create_if_missing(true),
        )
        .await
        .expect("open");
    sqlx::query("CREATE TABLE hosts (id TEXT PRIMARY KEY, credential_ref TEXT)")
        .execute(&pool)
        .await
        .expect("hosts");
    sqlx::query("CREATE TABLE ssh_keys (id TEXT PRIMARY KEY, credential_ref TEXT)")
        .execute(&pool)
        .await
        .expect("keys");
    sqlx::query("CREATE TABLE ai_model_profiles (id TEXT PRIMARY KEY, secret_ref TEXT)")
        .execute(&pool)
        .await
        .expect("models");
    for (id, reference) in hosts {
        sqlx::query("INSERT INTO hosts (id, credential_ref) VALUES (?, ?)")
            .bind(id)
            .bind(reference)
            .execute(&pool)
            .await
            .expect("host ref");
    }
    for (id, reference) in keys {
        sqlx::query("INSERT INTO ssh_keys (id, credential_ref) VALUES (?, ?)")
            .bind(id)
            .bind(reference)
            .execute(&pool)
            .await
            .expect("key ref");
    }
    for (id, reference) in models {
        sqlx::query("INSERT INTO ai_model_profiles (id, secret_ref) VALUES (?, ?)")
            .bind(id)
            .bind(reference)
            .execute(&pool)
            .await
            .expect("model ref");
    }
    pool.close().await;
    path
}

#[test]
fn a_valid_backup_is_accepted_and_describes_itself() {
    let dir = scratch("valid");
    let manifest_path = write_valid_backup(&dir);
    let manifest = read_and_verify_manifest(&manifest_path).expect("a matching backup verifies");
    assert_eq!(manifest.tables, 12);
    assert_eq!(manifest.rows, 340);
    assert_eq!(manifest.app_version, "0.0.1-dev.2");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_snapshot_edited_after_the_manifest_was_written_is_refused() {
    /*
     * The manifest is a claim from the moment it was written. A crash mid-copy, a partial
     * file, or somebody editing the snapshot all leave a well-formed manifest with stale
     * numbers — which is why the hash is recomputed rather than trusted.
     */
    let dir = scratch("database-edited");
    let manifest_path = write_valid_backup(&dir);
    std::fs::write(dir.join("manual-1.db"), b"a different database entirely").expect("edit");

    let error = read_and_verify_manifest(&manifest_path).expect_err("must refuse");
    assert!(
        matches!(
            error,
            RestoreError::ChecksumMismatch {
                what: "database",
                ..
            }
        ),
        "{error}"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_vault_edited_after_the_manifest_was_written_is_refused() {
    /*
     * The pair must be consistent. Restoring a database whose credential references point
     * at a vault that has since changed gives hosts that cannot authenticate — the DDQ15
     * audit's "有一堆指向不存在密文的引用".
     */
    let dir = scratch("vault-edited");
    let manifest_path = write_valid_backup(&dir);
    std::fs::write(dir.join("manual-1.vault.json"), br#"{"entries":{"x":1}}"#).expect("edit");

    let error = read_and_verify_manifest(&manifest_path).expect_err("must refuse");
    assert!(
        matches!(error, RestoreError::ChecksumMismatch { what: "vault", .. }),
        "{error}"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_manifest_that_names_a_missing_vault_is_refused() {
    let dir = scratch("vault-missing");
    let manifest_path = write_valid_backup(&dir);
    std::fs::remove_file(dir.join("manual-1.vault.json")).expect("delete the vault");

    let error = read_and_verify_manifest(&manifest_path).expect_err("must refuse");
    assert!(matches!(error, RestoreError::VaultMissing), "{error}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_manifest_with_half_a_vault_pair_is_refused() {
    // `vaultFile` without `vaultSha256` (or the reverse) describes nothing checkable.
    let dir = scratch("half-pair");
    let manifest_path = write_valid_backup(&dir);
    let mut manifest = read_manifest(&manifest_path);
    manifest.vault_sha256 = None;
    write_manifest_json(&manifest_path, &manifest);

    let error = read_and_verify_manifest(&manifest_path).expect_err("must refuse");
    assert!(matches!(error, RestoreError::Refused(_)), "{error}");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_path_that_escapes_the_backup_directory_is_refused() {
    /*
     * ## Why this is a security case, not a tidiness case
     *
     * A manifest is a file, and a file can be edited. `databaseFile: "../../terminal.db"`
     * would point the restore at the live database and then "verify" it against itself —
     * every checksum passes, and the restore replaces the user's data with the data it was
     * already showing them.
     */
    let dir = scratch("escape");
    let manifest_path = write_valid_backup(&dir);
    let mut manifest = read_manifest(&manifest_path);
    manifest.database_file = "../outside.db".to_string();
    /*
     * The checksum must match whatever that path resolves to, or the test would pass for
     * the wrong reason (a mismatch rather than the containment refusal).
     */
    let outside = dir.parent().expect("parent").join("outside.db");
    std::fs::write(&outside, b"live database").expect("outside file");
    manifest.database_sha256 = sha256_file(&outside).expect("hash");
    write_manifest_json(&manifest_path, &manifest);

    let error = read_and_verify_manifest(&manifest_path).expect_err("must refuse");
    assert!(
        matches!(
            error,
            RestoreError::ManifestMissing { .. } | RestoreError::Refused(_)
        ),
        "a path outside the backup directory must be refused, got: {error}"
    );
    let _ = std::fs::remove_file(&outside);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn an_unknown_schema_version_is_refused_rather_than_guessed() {
    let dir = scratch("schema");
    let manifest_path = write_valid_backup(&dir);
    let mut manifest = read_manifest(&manifest_path);
    manifest.schema_version = "v99".to_string();
    write_manifest_json(&manifest_path, &manifest);

    let error = read_and_verify_manifest(&manifest_path).expect_err("must refuse");
    assert!(
        matches!(error, RestoreError::ManifestUnsupported { .. }),
        "{error}"
    );
    let message = error.to_string();
    assert!(
        message.contains("v99"),
        "the refusal must name the version: {message}"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_missing_manifest_names_the_path_it_looked_at() {
    let dir = scratch("absent");
    let error = read_and_verify_manifest(&dir.join("nope.manifest.json")).expect_err("must refuse");
    assert!(
        matches!(error, RestoreError::ManifestMissing { .. }),
        "{error}"
    );
    assert!(error.to_string().contains("nope.manifest.json"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn the_manifest_is_found_by_deriving_its_name_from_the_snapshot() {
    /*
     * A restore is chosen by picking a backup file. If the manifest name were stored
     * somewhere else, a directory listing and a restore could disagree about which manifest
     * belongs to which snapshot; deriving it means there is one rule.
     */
    let snapshot = PathBuf::from("/tmp/backups/manual-1700000000000.db");
    assert_eq!(
        manifest_path_for(&snapshot),
        PathBuf::from("/tmp/backups/manual-1700000000000.manifest.json")
    );
}

#[test]
fn an_old_manifest_without_credential_scope_fields_still_verifies() {
    let dir = scratch("old-manifest-scope");
    let manifest_path = write_valid_backup(&dir);
    let mut value: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&manifest_path).expect("manifest"))
            .expect("json");
    value
        .as_object_mut()
        .expect("object")
        .remove("localProfileId");
    value
        .as_object_mut()
        .expect("object")
        .remove("externalCredentialRefs");
    std::fs::write(
        &manifest_path,
        serde_json::to_string_pretty(&value).expect("json"),
    )
    .expect("write");

    let manifest = read_and_verify_manifest(&manifest_path).expect("old manifest is readable");
    assert_eq!(manifest.local_profile_id, None);
    assert_eq!(
        manifest.external_credential_refs, 0,
        "an older manifest's absent count means 'unknown to the manifest', not a reason to trust it"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_new_manifest_records_the_profile_and_external_credential_scope() {
    let dir = scratch("manifest-scope");
    let snapshot = dir.join("manual-scope.db");
    std::fs::write(&snapshot, b"SQLite format 3\0scope").expect("snapshot");
    let report = crate::user_backup::UserBackupReport {
        database_path: snapshot.display().to_string(),
        vault_path: None,
        tables: 1,
        rows: 1,
        vault_copied: false,
        local_profile_id: Some("00000000-0000-4000-8000-000000000001".into()),
        external_credential_refs: 2,
    };
    let manifest_path = write_manifest(&snapshot, None, &report, "0.0.1-dev.2").expect("manifest");
    let manifest = read_manifest(&manifest_path);
    assert_eq!(
        manifest.local_profile_id.as_deref(),
        Some("00000000-0000-4000-8000-000000000001")
    );
    assert_eq!(manifest.external_credential_refs, 2);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_same_device_external_ref_is_verified_by_reading_every_kind() {
    let reference = system_ref("profile-a", 4, &["privateKey", "passphrase"]);
    let database = backup_database_with_refs(
        "restore-external-same-device",
        &[("host-a", reference.as_str())],
        &[],
        &[],
    )
    .await;
    let provider = std::sync::Arc::new(FakeProvider::default());
    provider.insert(
        CredentialResourceType::Host,
        "host-a",
        4,
        "privateKey",
        "private",
    );
    provider.insert(
        CredentialResourceType::Host,
        "host-a",
        4,
        "passphrase",
        "passphrase",
    );

    let scan = scan_restore_credentials(&database, Some("profile-a"), move |_| {
        Some(provider.clone() as Arc<dyn MigrationSecretProvider>)
    })
    .await
    .expect("scan");
    assert_eq!(scan.external_credential_refs, 1);
    assert_eq!(scan.missing_external_credential_refs, 0);
    assert!(!scan.credentials_need_rebind);
}

#[tokio::test]
async fn a_foreign_profile_or_a_removed_generation_requires_rebinding() {
    let reference = system_ref("profile-a", 4, &["password"]);
    let database = backup_database_with_refs(
        "restore-external-removed",
        &[("host-a", reference.as_str())],
        &[],
        &[],
    )
    .await;

    let foreign = scan_restore_credentials(&database, Some("profile-b"), |_| {
        panic!("a foreign profile must not read this device's provider")
    })
    .await
    .expect("scan");
    assert_eq!(foreign.external_credential_refs, 1);
    assert_eq!(foreign.missing_external_credential_refs, 1);
    assert!(foreign.credentials_need_rebind);

    let empty = std::sync::Arc::new(FakeProvider::default());
    let removed = scan_restore_credentials(&database, Some("profile-a"), move |_| {
        Some(empty.clone() as Arc<dyn MigrationSecretProvider>)
    })
    .await
    .expect("scan");
    assert_eq!(removed.missing_external_credential_refs, 1);
    assert!(
        removed.credentials_need_rebind,
        "restoring only the database cannot recreate a cleaned-up system entry"
    );
}

#[tokio::test]
async fn unknown_damaged_and_newer_refs_are_reported_without_touching_them() {
    let unknown = r#"{"kinds":["password"],"provider":"keychain","version":1}"#;
    let damaged = r#"{"formatVersion":2,"provider":"system-keychain""#;
    let future = r#"{"formatVersion":3,"kinds":["password"],"profileId":"profile-a","provider":"system-keychain","version":1}"#;
    let database = backup_database_with_refs(
        "restore-external-unreadable",
        &[("host-unknown", unknown), ("host-future", future)],
        &[("key-damaged", damaged)],
        &[],
    )
    .await;
    let before = std::fs::read(&database).expect("backup bytes before");

    let scan = scan_restore_credentials(&database, Some("profile-a"), |_| None)
        .await
        .expect("scan");
    assert_eq!(scan.external_credential_refs, 3);
    assert_eq!(scan.missing_external_credential_refs, 3);
    assert!(scan.credentials_need_rebind);
    assert_eq!(
        std::fs::read(&database).expect("backup bytes after"),
        before,
        "the scan must be read-only"
    );
}

#[tokio::test]
async fn vault_refs_are_covered_by_the_copied_vault_and_do_not_need_rebind() {
    let vault = r#"{"kinds":["password"],"provider":"vault","version":3}"#;
    let legacy_vault = r#"{"kinds":["password"],"provider":"vault"}"#;
    let database = backup_database_with_refs(
        "restore-vault-only",
        &[("host-vault", vault), ("host-legacy", legacy_vault)],
        &[],
        &[],
    )
    .await;
    let scan = scan_restore_credentials(&database, Some("profile-a"), |_| None)
        .await
        .expect("scan");
    assert_eq!(scan.external_credential_refs, 0);
    assert_eq!(scan.missing_external_credential_refs, 0);
    assert!(!scan.credentials_need_rebind);
}

// ---------------------------------------------------------------------------
// Applying a restore.
// ---------------------------------------------------------------------------

use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection, SqlitePoolOptions};
use sqlx::Connection;

/// The quiesce step for tests that do not hold the files open.
///
/// `apply_restore` releases the process's connection pool before it copies or replaces
/// anything. Most cases here never opened one, so the honest stand-in is a future that
/// resolves immediately — and the cases that *do* hold a pool pass their own, which is how
/// "the release happens before the swap" is observable instead of assumed.
fn no_handles_held() -> std::future::Ready<Result<(), String>> {
    std::future::ready(Ok(()))
}

async fn database_with(dir: &Path, name: &str, marker: &str) -> PathBuf {
    let path = dir.join(name);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(&path)
                .create_if_missing(true),
        )
        .await
        .expect("open");
    sqlx::query("CREATE TABLE IF NOT EXISTS markers (value TEXT NOT NULL)")
        .execute(&pool)
        .await
        .expect("schema");
    sqlx::query("DELETE FROM markers")
        .execute(&pool)
        .await
        .expect("clear");
    sqlx::query("INSERT INTO markers (value) VALUES (?)")
        .bind(marker)
        .execute(&pool)
        .await
        .expect("insert");
    pool.close().await;
    path
}

async fn marker_of(path: &Path) -> String {
    let mut connection =
        SqliteConnection::connect_with(&SqliteConnectOptions::new().filename(path).read_only(true))
            .await
            .expect("open read-only");
    let value: String = sqlx::query_scalar("SELECT value FROM markers")
        .fetch_one(&mut connection)
        .await
        .expect("read");
    let _ = connection.close().await;
    value
}

/// A backup directory holding `backup-marker`, ready to be applied.
async fn backup_with(dir: &Path, marker: &str, with_vault: bool) -> PathBuf {
    let backups = dir.join("backups");
    std::fs::create_dir_all(&backups).expect("backups dir");
    let database = database_with(&backups, "manual-9.db", marker).await;
    let vault = if with_vault {
        let path = backups.join("manual-9.vault.json");
        std::fs::write(&path, b"backup-vault").expect("vault");
        Some(path)
    } else {
        None
    };
    let manifest = BackupManifest {
        schema_version: MANIFEST_SCHEMA.to_string(),
        database_file: "manual-9.db".to_string(),
        database_sha256: sha256_file(&database).expect("hash"),
        vault_file: vault.as_ref().map(|_| "manual-9.vault.json".to_string()),
        vault_sha256: vault.as_ref().map(|p| sha256_file(p).expect("hash")),
        app_version: "0.0.1-dev.2".to_string(),
        created_at: 9,
        tables: 1,
        rows: 1,
        local_profile_id: None,
        external_credential_refs: 0,
    };
    let path = manifest_path_for(&database);
    write_manifest_json(&path, &manifest);
    path
}

#[tokio::test]
async fn a_restore_replaces_the_database_and_keeps_the_old_one() {
    /*
     * The two claims that matter, together: the live database now holds the backup's
     * content, and the content it replaced is still on disk. A restore that gets the first
     * right and the second wrong destroys the only copy of whatever the user had.
     */
    let dir = scratch("restore-apply");
    let data = dir.join("data");
    std::fs::create_dir_all(&data).expect("data dir");
    let live = database_with(&data, "terminal.db", "live-marker").await;
    let manifest_path = backup_with(&dir, "backup-marker", false).await;
    let manifest = read_and_verify_manifest(&manifest_path).expect("verify");

    let outcome = apply_restore(
        ApplyRestoreArgs {
            database: &live,
            data_directory: &data,
            source_database: &dir.join("backups/manual-9.db"),
            source_vault: None,
            live_vault: &dir.join("vault.json"),
            manifest: &manifest,
        },
        no_handles_held(),
    )
    .await
    .expect("restore");

    assert_eq!(marker_of(&live).await, "backup-marker");
    let preserved = PathBuf::from(&outcome.pre_restore_snapshot);
    assert!(preserved.exists(), "the replaced database must be kept");
    assert_eq!(
        marker_of(&preserved).await,
        "live-marker",
        "the preserved copy must be the data that was replaced"
    );
    assert!(outcome.stages.contains(&"COMMIT".to_string()));
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_restore_carries_the_vault_from_the_same_backup() {
    /*
     * Restoring the database alone leaves credential references pointing at the *old*
     * vault. The pair has to move together or the hosts cannot authenticate — the DDQ15
     * audit's central finding.
     */
    let dir = scratch("restore-vault");
    let data = dir.join("data");
    std::fs::create_dir_all(&data).expect("data dir");
    let live = database_with(&data, "terminal.db", "live").await;
    let live_vault = dir.join("config/terminal/vault.json");
    std::fs::create_dir_all(live_vault.parent().unwrap()).expect("vault dir");
    std::fs::write(&live_vault, b"live-vault").expect("live vault");
    let manifest_path = backup_with(&dir, "backup", true).await;
    let manifest = read_and_verify_manifest(&manifest_path).expect("verify");

    let outcome = apply_restore(
        ApplyRestoreArgs {
            database: &live,
            data_directory: &data,
            source_database: &dir.join("backups/manual-9.db"),
            source_vault: Some(&dir.join("backups/manual-9.vault.json")),
            live_vault: &live_vault,
            manifest: &manifest,
        },
        no_handles_held(),
    )
    .await
    .expect("restore");

    assert_eq!(
        std::fs::read(&live_vault).expect("read"),
        b"backup-vault",
        "the vault must come from the same backup as the database"
    );
    let preserved = PathBuf::from(outcome.pre_restore_vault.expect("preserved vault"));
    assert_eq!(
        std::fs::read(&preserved).expect("read"),
        b"live-vault",
        "the replaced vault must be kept"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_failed_verification_leaves_the_live_database_untouched() {
    /*
     * The staging step happens before the journal, and the journal before the swap. A
     * backup whose bytes do not match its manifest must stop at verification — with the
     * live database still holding what it held.
     */
    let dir = scratch("restore-refuse");
    let data = dir.join("data");
    std::fs::create_dir_all(&data).expect("data dir");
    let live = database_with(&data, "terminal.db", "live-marker").await;
    let manifest_path = backup_with(&dir, "backup-marker", false).await;
    std::fs::write(dir.join("backups/manual-9.db"), b"not the recorded bytes").expect("tamper");

    let error = read_and_verify_manifest(&manifest_path).expect_err("must refuse");
    assert!(
        matches!(error, RestoreError::ChecksumMismatch { .. }),
        "{error}"
    );
    assert_eq!(
        marker_of(&live).await,
        "live-marker",
        "a refused restore must not touch the live database"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn the_journal_is_removed_only_after_the_swap_completes() {
    // A journal left behind is how the next launch knows a restore was interrupted; one
    // removed early would hide an interrupted restore from the recovery path.
    let dir = scratch("restore-journal");
    let data = dir.join("data");
    std::fs::create_dir_all(&data).expect("data dir");
    let live = database_with(&data, "terminal.db", "live").await;
    let manifest_path = backup_with(&dir, "backup", false).await;
    let manifest = read_and_verify_manifest(&manifest_path).expect("verify");

    apply_restore(
        ApplyRestoreArgs {
            database: &live,
            data_directory: &data,
            source_database: &dir.join("backups/manual-9.db"),
            source_vault: None,
            live_vault: &dir.join("vault.json"),
            manifest: &manifest,
        },
        no_handles_held(),
    )
    .await
    .expect("restore");

    assert!(
        !journal_path(&data).exists(),
        "a completed restore must leave no journal"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

/// A pool held open on the live database, the way the process holds one.
///
/// Returns the pool plus a reader that reports what a connection **in that pool** sees. The
/// distinction is the whole point: a restore that replaces the file under a live pool leaves
/// the pool's connections on the old inode, and only reading through them shows it.
async fn live_pool(database: &Path) -> (sqlx::Pool<sqlx::Sqlite>, std::path::PathBuf) {
    let pool = SqlitePoolOptions::new()
        .max_connections(2)
        .connect_with(SqliteConnectOptions::new().filename(database))
        .await
        .expect("open live pool");
    // Touch the file the way a real write does, so the WAL exists and is held.
    sqlx::query("PRAGMA journal_mode=WAL")
        .execute(&pool)
        .await
        .expect("wal");
    sqlx::query("INSERT INTO markers (value) VALUES ('pool-was-here')")
        .execute(&pool)
        .await
        .expect("write");
    (pool, database.to_path_buf())
}

#[tokio::test]
async fn a_restore_releases_the_live_pool_before_it_swaps() {
    /*
     * ## The defect this pins
     *
     * `tauri_plugin_sql` holds a pool open for the life of the process. The restore deletes
     * `-wal`/`-shm` and renames over `terminal.db`; on Windows that fails outright
     * ("os error 32", measured on `windows-latest` run 46829504794), and on POSIX it
     * "succeeds" while leaving every pooled connection on the **replaced inode** — so the
     * app keeps reading pre-restore data and writing to a file nothing will read again.
     *
     * The pool here is the app's: opened before the restore, closed by the restore's own
     * quiesce step, then asked what it can still see. A closed pool refuses to serve, which
     * is the honest outcome — the frontend has to `Database.load` again, which is exactly
     * what the product does after a restore.
     *
     * With the quiesce call removed, the pool stays open, keeps serving the old data, and
     * this assertion fails on every platform — which is why it is written against the pool
     * and not against the delete.
     */
    let dir = scratch("restore-quiesce");
    let data = dir.join("data");
    std::fs::create_dir_all(&data).expect("data dir");
    let live = database_with(&data, "terminal.db", "live-marker").await;
    let (pool, _) = live_pool(&live).await;
    let manifest_path = backup_with(&dir, "backup-marker", false).await;
    let manifest = read_and_verify_manifest(&manifest_path).expect("verify");

    let held = pool.clone();
    let outcome = apply_restore(
        ApplyRestoreArgs {
            database: &live,
            data_directory: &data,
            source_database: &dir.join("backups/manual-9.db"),
            source_vault: None,
            live_vault: &dir.join("vault.json"),
            manifest: &manifest,
        },
        async move {
            held.close().await;
            Ok(())
        },
    )
    .await
    .expect("restore");

    assert!(outcome.stages.contains(&"COMMIT".to_string()));
    assert!(
        pool.is_closed(),
        "the restore must have released the process's pool before replacing the file"
    );
    /*
     * And the file itself now holds the backup, read by a connection that is not the pool:
     * releasing the handles must not be mistaken for the restore failing to land.
     */
    assert_eq!(marker_of(&live).await, "backup-marker");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn removing_sidecars_deletes_every_wal_shm_and_journal_beside_the_database() {
    /*
     * ## Why this is a direct test and not an end-to-end one
     *
     * I first wrote an end-to-end version of this expecting `remove_sidecars` to be what
     * keeps stale WAL frames out of a restored database. It is not, and the test passed
     * with the call deleted — measured. The reason is `checkpoint`: `apply_restore` runs
     * `wal_checkpoint(TRUNCATE)` on the live database **before** staging, which empties the
     * sidecar, and SQLite then discards a stale `-wal` whose header does not match the file
     * it sits beside.
     *
     * So this is **defence in depth, not the mechanism**, and claiming otherwise would be a
     * test that describes an importance the code does not have. It is tested directly: the
     * function has one job and it is checkable on its own. `-shm` is included because a
     * shared-memory file left behind keeps a claim that a reader may take at face value.
     */
    let dir = scratch("sidecars");
    let database = dir.join("terminal.db");
    std::fs::write(&database, b"database").expect("database");
    for suffix in ["-wal", "-shm", "-journal"] {
        std::fs::write(
            PathBuf::from(format!("{}{suffix}", database.display())),
            b"x",
        )
        .expect("sidecar");
    }

    remove_sidecars(&database).expect("removal");

    for suffix in ["-wal", "-shm", "-journal"] {
        assert!(
            !PathBuf::from(format!("{}{suffix}", database.display())).exists(),
            "{suffix} must be gone"
        );
    }
    assert!(database.exists(), "the database itself must be untouched");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn removing_sidecars_tolerates_a_database_that_has_none() {
    // Every database that was closed cleanly. The function must be a no-op, not an error.
    let dir = scratch("sidecars-absent");
    let database = dir.join("terminal.db");
    std::fs::write(&database, b"database").expect("database");
    remove_sidecars(&database).expect("a database with no sidecars is not a failure");
    let _ = std::fs::remove_dir_all(&dir);
}

// ---------------------------------------------------------------------------
// Interrupted restores.
// ---------------------------------------------------------------------------

fn write_journal(directory: &Path, journal: &RestoreJournal) {
    std::fs::write(
        journal_path(directory),
        serde_json::to_string_pretty(journal).expect("json"),
    )
    .expect("journal");
}

#[tokio::test]
async fn an_interrupted_restore_before_the_swap_discards_staging_and_keeps_the_data() {
    /*
     * `staged` means the journal was written and nothing live was touched. The correct
     * recovery is to remove the staged copies — not to apply them, and not to roll back
     * data that was never changed.
     */
    let dir = scratch("interrupt-staged");
    let data = dir.join("data");
    std::fs::create_dir_all(&data).expect("data dir");
    let live = database_with(&data, "terminal.db", "live-marker").await;
    let staged = data.join("restore-staged.db");
    std::fs::write(&staged, b"half a restore").expect("staged");

    write_journal(
        &data,
        &RestoreJournal {
            schema_version: JOURNAL_SCHEMA.to_string(),
            pre_restore_snapshot: data.join("pre-restore-1.db").display().to_string(),
            pre_restore_vault: None,
            database_staged: staged.display().to_string(),
            vault_staged: None,
            phase: "staged".to_string(),
        },
    );

    let status = recover_interrupted_restore(&data)
        .await
        .expect("a journal was present");
    assert_eq!(
        status.state,
        crate::db_recovery::RecoveryState::RestoreInterrupted
    );
    assert!(!staged.exists(), "staged copies must be discarded");
    assert!(!journal_path(&data).exists(), "the journal must be cleared");
    assert_eq!(
        marker_of(&live).await,
        "live-marker",
        "an interrupted staged restore must not change the live database"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn an_interrupted_restore_mid_commit_puts_the_previous_database_back() {
    /*
     * `committing` is the state where the rename may or may not have landed. The
     * pre-restore copy is what makes the answer knowable; without it the app would have to
     * guess, and guessing wrong means handing the user a database from a restore they did
     * not finish.
     */
    let dir = scratch("interrupt-committing");
    let data = dir.join("data");
    std::fs::create_dir_all(&data).expect("data dir");
    /* The live file holds the *backup's* content: the rename had already happened. */
    let live = database_with(&data, "terminal.db", "half-applied-restore").await;
    let pre = data.join("pre-restore-1.db");
    stage_file(
        &database_with(&dir, "previous.db", "previous-marker").await,
        &pre,
    )
    .expect("pre-restore copy");

    write_journal(
        &data,
        &RestoreJournal {
            schema_version: JOURNAL_SCHEMA.to_string(),
            pre_restore_snapshot: pre.display().to_string(),
            pre_restore_vault: None,
            database_staged: data.join("restore-staged.db").display().to_string(),
            vault_staged: None,
            phase: "committing".to_string(),
        },
    );

    let status = recover_interrupted_restore(&data).await.expect("journal");
    assert_eq!(
        status.state,
        crate::db_recovery::RecoveryState::RestoreInterrupted
    );
    assert_eq!(
        marker_of(&live).await,
        "previous-marker",
        "the state the user was in before the restore is the one to return to"
    );
    assert!(
        pre.exists(),
        "the pre-restore copy is never deleted by the recovery path — it is the fallback if this rollback is itself wrong"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn an_interrupted_restore_without_its_pre_restore_copy_refuses_to_guess() {
    /*
     * The worst case: the swap may have partly happened and there is nothing to put back.
     * The only honest verdict is to say so and stop — not to declare the profile healthy
     * because a file exists.
     */
    let dir = scratch("interrupt-no-fallback");
    let data = dir.join("data");
    std::fs::create_dir_all(&data).expect("data dir");
    database_with(&data, "terminal.db", "whatever").await;

    write_journal(
        &data,
        &RestoreJournal {
            schema_version: JOURNAL_SCHEMA.to_string(),
            pre_restore_snapshot: data.join("missing.db").display().to_string(),
            pre_restore_vault: None,
            database_staged: data.join("restore-staged.db").display().to_string(),
            vault_staged: None,
            phase: "committing".to_string(),
        },
    );

    let status = recover_interrupted_restore(&data).await.expect("journal");
    assert_eq!(
        status.state,
        crate::db_recovery::RecoveryState::RestoreInterrupted
    );
    assert!(
        status.reason.contains("missing"),
        "the refusal must name what it could not find: {}",
        status.reason
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn a_journal_with_an_unknown_schema_is_reported_not_ignored() {
    // A newer build's journal must not be read by this one as if it were `v1`.
    let dir = scratch("interrupt-schema");
    let data = dir.join("data");
    std::fs::create_dir_all(&data).expect("data dir");
    database_with(&data, "terminal.db", "x").await;

    write_journal(
        &data,
        &RestoreJournal {
            schema_version: "v99".to_string(),
            pre_restore_snapshot: String::new(),
            pre_restore_vault: None,
            database_staged: String::new(),
            vault_staged: None,
            phase: "staged".to_string(),
        },
    );

    let status = recover_interrupted_restore(&data).await.expect("journal");
    assert_eq!(
        status.state,
        crate::db_recovery::RecoveryState::RestoreInterrupted
    );
    assert!(status.reason.contains("v99"), "{}", status.reason);
    assert!(
        journal_path(&data).exists(),
        "a journal it cannot understand must be left in place for a build that can"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn no_journal_means_no_interrupted_restore() {
    // The ordinary case: the startup path must stay a no-op, not report a restore.
    let dir = scratch("interrupt-none");
    let data = dir.join("data");
    std::fs::create_dir_all(&data).expect("data dir");
    assert!(recover_interrupted_restore(&data).await.is_none());
    let _ = std::fs::remove_dir_all(&dir);
}
