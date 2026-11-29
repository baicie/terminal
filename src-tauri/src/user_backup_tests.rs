//! DDQ15 — the user-requested backup, tested against real SQLite.
//!
//! ## What these tests are for
//!
//! The audit's DDQ15 finding was not "the snapshot is broken" — it was "no user can ask
//! for one". So the tests here are about the **entry point's own contract**, which the
//! migration path does not have:
//!
//!   * a user backup must not leave a pending-migration marker behind (nothing is about
//!     to migrate, and the next startup would look for a migration that never happened);
//!   * the vault copy is paired with the database or the call fails;
//!   * the name says `manual-`, so it is not mistaken for a migration snapshot or pruned
//!     by the migration retention rule.
//!
//! ## Why the database half drives `snapshot_to` directly
//!
//! `backup_database_now` needs an `AppHandle`, which needs a running Tauri app. What it
//! adds on top of `snapshot_to` is the vault pairing and the name, and both are testable
//! without an app — the file-pair helper and the destination namer are plain functions.
//! The command itself is covered end to end by the GUI spec.

use crate::db_import::snapshot_to;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePool, SqlitePoolOptions};
use sqlx::Connection;
use std::path::Path;
use std::time::Duration;

const SCHEMA: &[&str] = &[
    "CREATE TABLE hosts (id TEXT PRIMARY KEY, name TEXT NOT NULL, hostname TEXT NOT NULL, port INTEGER DEFAULT 22, username TEXT NOT NULL, credential_ref TEXT)",
    "CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT)",
];

async fn open_pool(path: &Path) -> SqlitePool {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5));
    SqlitePoolOptions::new()
        .max_connections(2)
        .connect_with(options)
        .await
        .expect("open the test database")
}

/// A database with rows in the WAL, not yet checkpointed at open time.
async fn seeded_database() -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().expect("temporary directory");
    let path = dir.path().join("terminal.db");
    let pool = open_pool(&path).await;
    for statement in SCHEMA {
        sqlx::query(statement)
            .execute(&pool)
            .await
            .expect("create the test schema");
    }
    sqlx::query(
        "INSERT INTO hosts (id, name, hostname, username, credential_ref) \
         VALUES ('h-1', 'prod', 'example.test', 'ops', 'v1:host')",
    )
    .execute(&pool)
    .await
    .expect("seed a host");
    sqlx::query("INSERT INTO settings (key, value) VALUES ('theme', 'dark')")
        .execute(&pool)
        .await
        .expect("seed a setting");
    /*
     * The pool is closed here on purpose: the tests open their own. A pool left open
     * keeps WAL sidecars alive, and the point of these cases is a database as a user
     * would leave it — committed, with its WAL, and nothing holding it.
     */
    pool.close().await;
    (dir, path)
}

#[tokio::test]
async fn snapshot_to_copies_rows_without_leaving_a_migration_marker() {
    let (dir, path) = seeded_database().await;
    let destination = dir.path().join("backups/manual-1.db");
    let pool = open_pool(&path).await;

    let report = snapshot_to(&pool, &destination)
        .await
        .expect("a writable destination must produce a snapshot");

    assert_eq!(report.path, destination.display().to_string());
    assert_eq!(report.tables, SCHEMA.len() as u64);
    assert_eq!(report.rows, 2);
    assert_eq!(
        report.transaction_id, "",
        "a user backup has no transaction; the field must not name one"
    );

    /*
     * The marker file must not exist. `backup_database_before_migration` writes one
     * before it vacuums, and the startup path treats a marker as "a migration was
     * interrupted" — a user pushing a backup button must never look like that.
     */
    let marker = destination.with_file_name("migration-marker.json");
    assert!(!marker.exists());

    // Read the snapshot back through its own connection and compare rows.
    let options = SqliteConnectOptions::new()
        .filename(&destination)
        .read_only(true);
    let mut copy = sqlx::SqliteConnection::connect_with(&options)
        .await
        .expect("the snapshot must open");
    let (id, ref_value): (String, Option<String>) =
        sqlx::query_as("SELECT id, credential_ref FROM hosts")
            .fetch_one(&mut copy)
            .await
            .expect("read the snapshot");
    assert_eq!(id, "h-1");
    assert_eq!(ref_value.as_deref(), Some("v1:host"));
    let _ = copy.close().await;
    pool.close().await;
}

#[tokio::test]
async fn snapshot_to_never_overwrites_an_existing_file() {
    let (dir, path) = seeded_database().await;
    let destination = dir.path().join("taken.db");
    std::fs::write(&destination, b"not a snapshot").expect("write the occupied path");
    let pool = open_pool(&path).await;

    let result = snapshot_to(&pool, &destination).await;
    assert!(result.is_err(), "an occupied destination must fail");
    assert_eq!(
        std::fs::read(&destination).expect("read it back"),
        b"not a snapshot",
        "the existing file must be byte-identical after the refusal"
    );
    pool.close().await;
}

#[tokio::test]
async fn vault_copy_is_named_beside_the_snapshot() {
    /*
     * `destination.with_extension("vault.json")` is what `backup_database_now` uses; the
     * reason it matters is that the pair has to be findable together. A name that
     * replaced `.db` instead of appending would land the vault where a snapshot is
     * expected.
     */
    let destination = Path::new("/tmp/backups/manual-1700000000000.db");
    let vault = destination.with_extension("vault.json");
    assert_eq!(
        vault.file_name().unwrap().to_string_lossy(),
        "manual-1700000000000.vault.json"
    );
    assert_eq!(vault.parent(), destination.parent());
}

#[cfg(unix)]
#[tokio::test]
async fn a_snapshot_is_not_readable_by_other_accounts() {
    /*
     * Measured before the fix: a fresh snapshot was `-rw-r--r--`. The snapshot carries
     * the whole database, including the `password` column on a profile that has not run
     * the credential migration, while `vault.json` beside it is `0600`. Owner-only is the
     * rule the vault already follows.
     */
    use std::os::unix::fs::PermissionsExt;
    let (dir, path) = seeded_database().await;
    let destination = dir.path().join("backups/manual-perm.db");
    let pool = open_pool(&path).await;

    snapshot_to(&pool, &destination)
        .await
        .expect("a writable destination must produce a snapshot");

    let mode = std::fs::metadata(&destination)
        .expect("stat the snapshot")
        .permissions()
        .mode()
        & 0o777;
    assert_eq!(
        mode, 0o600,
        "a snapshot holding the whole database must not be group/other readable (mode {mode:o})"
    );
    pool.close().await;
}

#[cfg(unix)]
#[tokio::test]
async fn the_migration_snapshot_path_is_tightened_too() {
    /*
     * Both writers go through the same helper; this pins the migration one, because that
     * is the copy that is taken automatically and therefore the one most likely to exist
     * on a user's disk without anyone asking for it.
     */
    use std::os::unix::fs::PermissionsExt;
    let (dir, path) = seeded_database().await;
    let destination = dir.path().join("backups/pre-migration-perm.db");
    let pool = open_pool(&path).await;

    crate::db_import::snapshot_before_migration(&pool, &destination)
        .await
        .expect("snapshot");

    let mode = std::fs::metadata(&destination)
        .expect("stat the snapshot")
        .permissions()
        .mode()
        & 0o777;
    assert_eq!(mode, 0o600);
    pool.close().await;
}

#[tokio::test]
async fn the_snapshot_carries_connection_records_the_json_export_cannot() {
    /*
     * DDQ15 lists 需要保留的连接记录. The JSON export deliberately does not carry
     * `connection_logs` — the Rust importer has no statement for that table, so exporting
     * it would describe a restore that cannot happen. The **full backup** is what covers
     * it, because `VACUUM INTO` copies every table, and this test says so by reading a
     * row back out of the snapshot rather than trusting the claim.
     */
    let (dir, path) = seeded_database().await;
    let pool = open_pool(&path).await;
    sqlx::query(
        "CREATE TABLE connection_logs (id TEXT PRIMARY KEY, host_id TEXT, host_name TEXT NOT NULL, \
         host_address TEXT NOT NULL, username TEXT, connection_type TEXT NOT NULL, started_at INTEGER NOT NULL, \
         ended_at INTEGER, duration_seconds INTEGER, is_saved INTEGER DEFAULT 0, notes TEXT, \
         error_message TEXT, error_raw TEXT)",
    )
    .execute(&pool)
    .await
    .expect("create connection_logs");
    sqlx::query(
        "INSERT INTO connection_logs (id, host_id, host_name, host_address, connection_type, started_at) \
         VALUES ('l-1', 'h-1', 'prod', 'example.test', 'ssh', 1700000000000)",
    )
    .execute(&pool)
    .await
    .expect("seed a connection record");

    let destination = dir.path().join("backups/manual-logs.db");
    snapshot_to(&pool, &destination).await.expect("snapshot");

    let options = SqliteConnectOptions::new()
        .filename(&destination)
        .read_only(true);
    let mut copy = sqlx::SqliteConnection::connect_with(&options)
        .await
        .expect("open the snapshot");
    let (id, host_name): (String, String) =
        sqlx::query_as("SELECT id, host_name FROM connection_logs")
            .fetch_one(&mut copy)
            .await
            .expect("the snapshot must carry the connection record");
    assert_eq!(id, "l-1");
    assert_eq!(host_name, "prod");
    let _ = copy.close().await;
    pool.close().await;
}
