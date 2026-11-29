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
