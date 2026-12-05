//! Fault-injection tests for the transactional import.
//!
//! Every test runs against a real temporary SQLite database file: no statement
//! order is mocked, because the defect this code fixes was invisible to mocks.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePool, SqlitePoolOptions};
use sqlx::Row;

use super::payload::{parse_bound_ref, ImportPayload, PayloadError, MAX_RECORDS};
use super::writer::{fault_injection, run_import, ImportError};

/// Columns of every imported table, in schema order.
const TABLES: &[(&str, &[&str])] = &[
    (
        "hosts",
        &[
            "id",
            "name",
            "hostname",
            "port",
            "username",
            "auth_type",
            "password",
            "private_key",
            "certificate",
            "credential_ref",
            "group_id",
            "is_favorite",
            "color",
            "tags",
            "port_forwards",
            "startup_command",
            "environment",
            "jump_host_id",
            "jump_host_auth_type",
            "agent_forwarding",
            "shell_integration",
            "identity_file_path",
            "created_at",
            "updated_at",
        ],
    ),
    (
        "groups",
        &[
            "id",
            "name",
            "parent_id",
            "color",
            "inherit_settings",
            "settings",
            "order",
        ],
    ),
    (
        "snippets",
        &[
            "id",
            "name",
            "description",
            "script",
            "package_id",
            "tags",
            "variables",
        ],
    ),
    ("snippet_packages", &["id", "name", "description"]),
    (
        "ssh_keys",
        &[
            "id",
            "name",
            "key_type",
            "private_key",
            "public_key",
            "certificate",
            "passphrase",
            "credential_ref",
            "is_encrypted",
            "created_at",
            "updated_at",
        ],
    ),
    (
        "known_hosts",
        &[
            "id",
            "hostname",
            "port",
            "fingerprint",
            "key_type",
            "added_at",
        ],
    ),
    (
        "workspaces",
        &[
            "id",
            "name",
            "description",
            "icon",
            "color",
            "order",
            "is_active",
            "created_at",
            "updated_at",
        ],
    ),
    ("workspace_layouts", &["workspace_id", "layout_data"]),
    ("settings", &["key", "value"]),
];

/// The application schema, plus a deferred foreign key on workspace_layouts so
/// a real COMMIT can fail after every statement succeeded.
const SCHEMA: &[&str] = &[
    "CREATE TABLE IF NOT EXISTS hosts (id TEXT PRIMARY KEY, name TEXT NOT NULL, hostname TEXT NOT NULL, port INTEGER DEFAULT 22, username TEXT NOT NULL, auth_type TEXT DEFAULT 'password', password TEXT, private_key TEXT, certificate TEXT, credential_ref TEXT, group_id TEXT, is_favorite INTEGER DEFAULT 0, color TEXT, tags TEXT, port_forwards TEXT, startup_command TEXT, environment TEXT, jump_host_id TEXT, jump_host_auth_type TEXT, agent_forwarding INTEGER DEFAULT 0, shell_integration TEXT DEFAULT 'off', identity_file_path TEXT, created_at INTEGER, updated_at INTEGER)",
    "CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT, color TEXT, inherit_settings INTEGER DEFAULT 1, settings TEXT, \"order\" INTEGER DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS snippets (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, script TEXT NOT NULL, package_id TEXT, tags TEXT, variables TEXT)",
    "CREATE TABLE IF NOT EXISTS snippet_packages (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT)",
    "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)",
    "CREATE TABLE IF NOT EXISTS known_hosts (id TEXT PRIMARY KEY, hostname TEXT NOT NULL, port INTEGER DEFAULT 22, fingerprint TEXT NOT NULL, key_type TEXT, added_at INTEGER NOT NULL)",
    "CREATE TABLE IF NOT EXISTS ssh_keys (id TEXT PRIMARY KEY, name TEXT NOT NULL, key_type TEXT, private_key TEXT, public_key TEXT, certificate TEXT, passphrase TEXT, credential_ref TEXT, is_encrypted INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER)",
    "CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, icon TEXT, color TEXT, \"order\" INTEGER DEFAULT 0, is_active INTEGER DEFAULT 0, created_at INTEGER, updated_at INTEGER)",
    "CREATE TABLE IF NOT EXISTS workspace_layouts (workspace_id TEXT PRIMARY KEY, layout_data TEXT, FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED)",
];

const BUDGET: Duration = Duration::from_secs(20);

async fn test_pool(busy_timeout: Duration) -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().expect("temporary directory");
    let path = dir.path().join("import-test.db");
    let options = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(busy_timeout);
    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .connect_with(options)
        .await
        .expect("open the test database");
    for statement in SCHEMA {
        sqlx::query(statement)
            .execute(&pool)
            .await
            .expect("create the test schema");
    }
    (dir, pool)
}

/// One-connection pool that counts every connection handed back to it.
///
/// `after_release` is the pool's own release seam, so "the connection was
/// returned" is observed directly instead of inferred from internal counters.
async fn probed_pool() -> (tempfile::TempDir, SqlitePool, Arc<AtomicUsize>) {
    let dir = tempfile::tempdir().expect("temporary directory");
    let path = dir.path().join("import-probe.db");
    let released = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&released);
    let options = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5));
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .after_release(move |_conn, _meta| {
            let counter = Arc::clone(&counter);
            Box::pin(async move {
                counter.fetch_add(1, Ordering::SeqCst);
                Ok::<bool, sqlx::Error>(true)
            })
        })
        .connect_with(options)
        .await
        .expect("open the probed test database");
    for statement in SCHEMA {
        sqlx::query(statement)
            .execute(&pool)
            .await
            .expect("create the test schema");
    }
    (dir, pool, released)
}

/// Give the pool's release task the chance to run on a current-thread runtime.
async fn settle() {
    for _ in 0..100 {
        tokio::task::yield_now().await;
    }
}

/// `after_release` fires before the connection becomes visible as idle, so a
/// single `num_idle()` read races the pool's release task: it passed locally
/// and failed on CI once the scheduler differed. Polling closes that window
/// without weakening the assertion - it still fails if the connection never
/// comes back.
async fn wait_for_idle(pool: &SqlitePool, expected: usize) -> usize {
    for _ in 0..400 {
        if pool.num_idle() == expected {
            return expected;
        }
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    }
    pool.num_idle()
}

fn projection(columns: &[&str]) -> String {
    columns
        .iter()
        .map(|column| format!("quote(\"{column}\")"))
        .collect::<Vec<_>>()
        .join(" || '|' || ")
}

/// Full-database snapshot: every row of every imported table as one string.
async fn snapshot(pool: &SqlitePool) -> Vec<(String, Vec<String>)> {
    let mut out = Vec::new();
    for (table, columns) in TABLES {
        let sql = format!(
            "SELECT {} AS line FROM \"{table}\" ORDER BY line",
            projection(columns)
        );
        let rows: Vec<Option<String>> = sqlx::query_scalar(&sql)
            .fetch_all(pool)
            .await
            .expect("snapshot a table");
        out.push((
            (*table).to_string(),
            rows.into_iter()
                .map(|line| line.unwrap_or_default())
                .collect(),
        ));
    }
    out
}

/// One row rendered the same way the snapshot renders it.
async fn row_dump(pool: &SqlitePool, table: &str, key_column: &str, key: &str) -> String {
    let (name, columns) = TABLES
        .iter()
        .find(|(name, _)| *name == table)
        .expect("known table");
    let sql = format!(
        "SELECT {} FROM \"{name}\" WHERE \"{key_column}\" = ?",
        projection(columns)
    );
    sqlx::query_scalar::<_, Option<String>>(&sql)
        .bind(key)
        .fetch_one(pool)
        .await
        .expect("dump a row")
        .unwrap_or_default()
}

async fn count(pool: &SqlitePool, table: &str) -> i64 {
    sqlx::query_scalar::<_, i64>(&format!("SELECT COUNT(*) FROM \"{table}\""))
        .fetch_one(pool)
        .await
        .expect("count rows")
}

fn payload(value: serde_json::Value) -> ImportPayload {
    serde_json::from_value(value).expect("payload deserializes")
}

/// A backup carrying one row per table and every aligned column set.
fn full_backup(merge_mode: &str) -> ImportPayload {
    payload(json!({
        "mergeMode": merge_mode,
        "now": 9_000,
        "groups": [{
            "id": "g1", "name": "Group", "parent_id": null, "color": "#000",
            "inherit_settings": 1, "settings": "{}", "order": 3
        }],
        "hosts": [{
            "id": "h1", "name": "Target", "hostname": "target.example", "port": 22,
            "username": "root", "auth_type": "key", "certificate": "cert", "group_id": "g1",
            "is_favorite": 1, "color": "#fff", "tags": "[\"prod\"]", "port_forwards": "[]",
            "startup_command": "uptime", "environment": "{}", "jump_host_id": "j1",
            "jump_host_auth_type": "agent", "agent_forwarding": true,
            "shell_integration": "zsh", "identity_file_path": "~/.ssh/id_ed25519",
            "created_at": 100, "updated_at": 200
        }],
        "snippetPackages": [{ "id": "p1", "name": "Package", "description": "pd" }],
        "snippets": [{
            "id": "s1", "name": "Snippet", "description": "d", "script": "echo hi",
            "package_id": "p1", "tags": "[]", "variables": "{}"
        }],
        "sshKeys": [{
            "id": "k1", "name": "Key", "key_type": "ed25519",
            "public_key": "pub", "certificate": "kc",
            "is_encrypted": 1, "created_at": 11, "updated_at": 12
        }],
        "knownHosts": [{
            "id": "kh1", "hostname": "target.example", "port": 22,
            "fingerprint": "SHA256:f", "key_type": "ssh-ed25519", "added_at": 7
        }],
        "workspaces": [{
            "id": "w1", "name": "Workspace", "description": "wd", "icon": "icon",
            "color": "#111", "order": 2, "is_active": 1, "created_at": 21, "updated_at": 22
        }],
        "workspaceLayouts": [
            { "workspaceId": "w1", "layoutData": { "tabs": [1, 2] } },
            { "workspaceId": "w1", "layoutData": null }
        ],
        "settings": { "app_settings": "{\"theme\":\"dark\"}", "numeric_setting": 42 }
    }))
}

fn merge_hosts(hosts: serde_json::Value) -> ImportPayload {
    payload(json!({ "mergeMode": "merge", "hosts": hosts }))
}

// (a) A statement failure halfway through must leave no trace.
#[tokio::test]
async fn mid_import_failure_leaves_the_database_untouched() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    let before = snapshot(&pool).await;

    let failing = payload(json!({
        "mergeMode": "merge",
        "groups": [{ "id": "g1", "name": "Group" }],
        "hosts": [
            { "id": "h1", "name": "First", "hostname": "a.example", "username": "root" },
            // hosts.name is NOT NULL: binding a missing name fails this statement.
            { "id": "h2", "hostname": "b.example", "username": "root" }
        ],
        "workspaces": [{ "id": "w1", "name": "Workspace" }],
        "settings": { "app_settings": "{}" }
    }));

    let error = run_import(&pool, &failing, BUDGET)
        .await
        .expect_err("a NOT NULL violation must fail the import");
    assert!(
        matches!(error, ImportError::RolledBack(_)),
        "unexpected error: {error}"
    );
    assert!(
        error.to_string().to_lowercase().contains("not null"),
        "unexpected message: {error}"
    );

    assert_eq!(
        snapshot(&pool).await,
        before,
        "a partially restored database survived the rollback"
    );
}

// (b) A unique constraint conflict must roll back every table in the batch.
#[tokio::test]
async fn unique_constraint_conflict_rolls_back_every_table() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    let before = snapshot(&pool).await;

    let conflicting = payload(json!({
        "mergeMode": "merge",
        "workspaces": [{ "id": "w1", "name": "Workspace" }],
        "snippets": [{ "id": "s1", "name": "Snippet", "script": "echo" }],
        "knownHosts": [
            { "id": "dup-id", "hostname": "a.example", "port": 22, "fingerprint": "SHA256:a", "key_type": "ssh-ed25519", "added_at": 1 },
            // Same primary key under a different hostname/port pair: the
            // existence probe passes, the INSERT hits the primary key.
            { "id": "dup-id", "hostname": "b.example", "port": 22, "fingerprint": "SHA256:b", "key_type": "ssh-ed25519", "added_at": 2 }
        ]
    }));

    let error = run_import(&pool, &conflicting, BUDGET)
        .await
        .expect_err("a primary key conflict must fail the import");
    assert!(
        matches!(error, ImportError::RolledBack(_)),
        "unexpected error: {error}"
    );
    assert!(
        error.to_string().contains("UNIQUE"),
        "unexpected message: {error}"
    );
    assert_eq!(snapshot(&pool).await, before, "conflicting batch left rows");
}

// (c) Another writer holding the lock must produce an error, never silence.
#[tokio::test]
async fn a_concurrent_writer_lock_surfaces_as_an_error() {
    let (_dir, pool) = test_pool(Duration::from_millis(150)).await;
    let mut blocker = pool.acquire().await.expect("second connection");
    sqlx::query("BEGIN IMMEDIATE")
        .execute(&mut *blocker)
        .await
        .expect("hold the write lock");

    let error = run_import(
        &pool,
        &merge_hosts(json!([{ "id": "h1", "name": "N", "hostname": "a", "username": "u" }])),
        Duration::from_secs(10),
    )
    .await
    .expect_err("a locked database must not report success");
    assert!(
        matches!(error, ImportError::Begin(_)),
        "unexpected error: {error}"
    );
    assert!(
        error.to_string().to_lowercase().contains("locked"),
        "unexpected message: {error}"
    );

    sqlx::query("ROLLBACK").execute(&mut *blocker).await.ok();
    drop(blocker);
    assert_eq!(count(&pool, "hosts").await, 0);
}

// (d) A COMMIT failure must be reported, not smoothed over.
#[tokio::test]
async fn a_commit_failure_is_reported_as_a_failure() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    let before = snapshot(&pool).await;

    let orphan_layout = payload(json!({
        "mergeMode": "merge",
        "workspaceLayouts": [{ "workspaceId": "missing", "layoutData": { "tabs": [] } }]
    }));

    let error = run_import(&pool, &orphan_layout, BUDGET)
        .await
        .expect_err("a deferred foreign key must fail the commit");
    match &error {
        ImportError::Commit(message) => assert!(
            message.to_lowercase().contains("foreign key"),
            "unexpected commit message: {message}"
        ),
        other => panic!("unexpected error: {other}"),
    }
    assert_eq!(
        snapshot(&pool).await,
        before,
        "a failed commit left the layout behind"
    );
}

// (e) Two imports racing must not interleave and must not duplicate rows.
#[tokio::test]
async fn concurrent_imports_serialize_without_cross_contamination() {
    let (_dir, pool) = test_pool(Duration::from_secs(2)).await;
    let build = || {
        merge_hosts(json!([
            { "id": "h1", "name": "One", "hostname": "one.example", "username": "root" },
            { "id": "h2", "name": "Two", "hostname": "two.example", "username": "root" }
        ]))
    };
    let first = build();
    let second = build();

    let (left, right) = tokio::join!(
        run_import(&pool, &first, BUDGET),
        run_import(&pool, &second, BUDGET)
    );
    let left = left.expect("first import");
    let right = right.expect("second import");

    assert!(left.hosts == 0 || right.hosts == 0, "both batches inserted");
    assert_eq!(
        left.hosts + right.hosts,
        2,
        "one batch must apply exactly once"
    );
    assert_eq!(count(&pool, "hosts").await, 2, "rows were duplicated");
    let hosts = snapshot(&pool)
        .await
        .into_iter()
        .find(|(table, _)| table == "hosts")
        .expect("hosts snapshot")
        .1;
    assert_eq!(hosts.len(), 2);
    assert!(hosts
        .iter()
        .all(|line| line.starts_with("'h1'") || line.starts_with("'h2'")));
}

// (f) A reader on another connection never sees a half-written import.
#[tokio::test]
async fn concurrent_reads_never_observe_a_partial_import() {
    let (_dir, pool) = test_pool(Duration::from_secs(2)).await;
    let rows = (0..2_000)
        .map(|index| {
            json!({
                "id": format!("h{index}"), "name": "Host", "hostname": "h.example", "username": "root"
            })
        })
        .collect::<Vec<_>>();
    let big = merge_hosts(json!(rows));

    let reader = pool.clone();
    let worker = tokio::spawn(async move { run_import(&pool, &big, BUDGET).await });

    let mut observed = Vec::new();
    while !worker.is_finished() {
        observed.push(count(&reader, "hosts").await);
        tokio::task::yield_now().await;
    }
    let report = worker
        .await
        .expect("join the import task")
        .expect("import with 2000 hosts");

    assert_eq!(report.hosts, 2_000);
    assert!(
        observed.iter().all(|seen| *seen == 0 || *seen == 2_000),
        "a reader observed a partial import: {observed:?}"
    );
    assert_eq!(count(&reader, "hosts").await, 2_000);
}

// (g) Replaying the same backup is idempotent under both modes.
#[tokio::test]
async fn reimporting_the_same_backup_does_not_duplicate_rows() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;

    let first = full_backup("merge");
    let report = run_import(&pool, &first, BUDGET)
        .await
        .expect("first import");
    assert_eq!(report.hosts, 1);
    assert_eq!(report.groups, 1);
    assert_eq!(report.snippets, 1);
    assert_eq!(report.snippet_packages, 1);
    assert_eq!(report.ssh_keys, 1);
    assert_eq!(report.known_hosts, 1);
    assert_eq!(report.workspaces, 1);
    let settled = snapshot(&pool).await;

    let replay = run_import(&pool, &full_backup("merge"), BUDGET)
        .await
        .expect("replayed import");
    assert_eq!(
        (
            replay.hosts,
            replay.groups,
            replay.snippets,
            replay.snippet_packages,
            replay.ssh_keys,
            replay.known_hosts,
            replay.workspaces,
        ),
        (0, 0, 0, 0, 0, 0, 0),
        "merge replay must not count unchanged rows"
    );
    assert_eq!(snapshot(&pool).await, settled, "merge replay changed rows");

    let replaced = run_import(&pool, &full_backup("replace"), BUDGET)
        .await
        .expect("replace import");
    assert_eq!(replaced.hosts, 1, "replace must rewrite the existing host");
    assert_eq!(count(&pool, "hosts").await, 1, "replace duplicated a host");
    assert_eq!(count(&pool, "known_hosts").await, 1);
    assert_eq!(count(&pool, "workspace_layouts").await, 1);
}

// (h) An older backup missing the newer columns still imports.
#[tokio::test]
async fn a_legacy_backup_missing_new_columns_imports_with_defaults() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;

    let legacy = payload(json!({
        "version": "1.0.0",
        "exportedAt": 1,
        "legacy_only_top_level": { "ignored": true },
        "hosts": [{
            "id": "h1", "name": "Legacy", "hostname": "legacy.example", "username": "root",
            "legacy_only_column": "ignored"
        }],
        "workspaces": [{ "id": "w1", "name": "Legacy" }],
        "sshKeys": [{ "id": "k1", "name": "Key" }],
        "snippets": [{ "id": "s1", "name": "Snippet", "script": "echo hi" }],
        "snippetPackages": [{ "id": "p1", "name": "Package" }],
        "knownHosts": [{
            "id": "kh1", "hostname": "legacy.example", "port": 22,
            "fingerprint": "SHA256:x", "added_at": 5
        }]
    }));

    let report = run_import(&pool, &legacy, BUDGET)
        .await
        .expect("a backup without the newer columns must import");
    assert_eq!(
        (
            report.hosts,
            report.workspaces,
            report.ssh_keys,
            report.snippets,
            report.snippet_packages,
            report.known_hosts,
        ),
        (1, 1, 1, 1, 1, 1),
        "every legacy row must be counted"
    );

    let row = sqlx::query(
        "SELECT agent_forwarding, shell_integration, certificate, jump_host_id, port FROM hosts WHERE id = ?",
    )
    .bind("h1")
    .fetch_one(&pool)
    .await
    .expect("legacy host row");
    assert_eq!(
        row.try_get::<Option<i64>, _>("agent_forwarding")
            .expect("agent_forwarding"),
        Some(0),
        "a missing agent_forwarding must normalize to 0, not NULL"
    );
    assert_eq!(
        row.try_get::<Option<String>, _>("shell_integration")
            .expect("shell_integration")
            .as_deref(),
        Some("off"),
        "a missing shell_integration must normalize to off"
    );
    assert_eq!(
        row.try_get::<Option<String>, _>("certificate")
            .expect("certificate"),
        None
    );
    assert_eq!(
        row.try_get::<Option<String>, _>("jump_host_id")
            .expect("jump_host_id"),
        None
    );
    assert_eq!(row.try_get::<Option<i64>, _>("port").expect("port"), None);
}

// Every column of every table lands in its own column.
#[tokio::test]
async fn every_column_round_trips_into_its_own_column() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    run_import(&pool, &full_backup("merge"), BUDGET)
        .await
        .expect("import a fully populated backup");

    assert_eq!(
        row_dump(&pool, "hosts", "id", "h1").await,
        // Phase 10.1: the two secret columns are NULL by construction, and
        // `credential_ref` is NULL because the file's reference is never persisted.
        "'h1'|'Target'|'target.example'|22|'root'|'key'|NULL|NULL|'cert'|NULL|'g1'|1|'#fff'|'[\"prod\"]'|'[]'|'uptime'|'{}'|'j1'|'agent'|1|'zsh'|'~/.ssh/id_ed25519'|100|200"
    );
    assert_eq!(
        row_dump(&pool, "groups", "id", "g1").await,
        "'g1'|'Group'|NULL|'#000'|1|'{}'|3"
    );
    assert_eq!(
        row_dump(&pool, "snippets", "id", "s1").await,
        "'s1'|'Snippet'|'d'|'echo hi'|'p1'|'[]'|'{}'"
    );
    assert_eq!(
        row_dump(&pool, "snippet_packages", "id", "p1").await,
        "'p1'|'Package'|'pd'"
    );
    assert_eq!(
        row_dump(&pool, "ssh_keys", "id", "k1").await,
        // Same rule for keys: the private half and passphrase are NULL, and the
        // file's own reference is not persisted.
        "'k1'|'Key'|'ed25519'|NULL|'pub'|'kc'|NULL|NULL|1|11|12"
    );
    assert_eq!(
        row_dump(&pool, "known_hosts", "id", "kh1").await,
        "'kh1'|'target.example'|22|'SHA256:f'|'ssh-ed25519'|7"
    );
    assert_eq!(
        row_dump(&pool, "workspaces", "id", "w1").await,
        "'w1'|'Workspace'|'wd'|'icon'|'#111'|2|1|21|22"
    );
    assert_eq!(
        row_dump(&pool, "workspace_layouts", "workspace_id", "w1").await,
        "'w1'|'{\"tabs\":[1,2]}'"
    );
    assert_eq!(
        row_dump(&pool, "settings", "key", "app_settings").await,
        "'app_settings'|'{\"theme\":\"dark\"}'"
    );
    assert_eq!(
        row_dump(&pool, "settings", "key", "numeric_setting").await,
        "'numeric_setting'|'42'"
    );
}

// Quota: too many records is refused before a connection is used.
#[tokio::test]
async fn an_oversized_record_count_is_refused() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    let oversized = ImportPayload {
        hosts: (0..=MAX_RECORDS).map(|_| Default::default()).collect(),
        ..Default::default()
    };

    let error = run_import(&pool, &oversized, BUDGET)
        .await
        .expect_err("an oversized import must be refused");
    match error {
        ImportError::Payload(PayloadError::TooManyRecords { records, limit }) => {
            assert_eq!(records, MAX_RECORDS + 1);
            assert_eq!(limit, MAX_RECORDS);
        }
        other => panic!("unexpected error: {other}"),
    }
    assert_eq!(count(&pool, "hosts").await, 0);
}

// Quota: an oversized payload is refused before it can be executed.
#[tokio::test]
async fn an_oversized_payload_is_refused() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    let huge = "x".repeat(33 * 1024 * 1024);
    let oversized =
        merge_hosts(json!([{ "id": "h1", "name": huge, "hostname": "a", "username": "u" }]));

    let error = run_import(&pool, &oversized, BUDGET)
        .await
        .expect_err("an oversized payload must be refused");
    assert!(
        matches!(error, ImportError::Payload(PayloadError::TooLarge { .. })),
        "unexpected error: {error}"
    );
    assert_eq!(count(&pool, "hosts").await, 0);
}

// Budget: a budget that expires rolls the transaction back.
#[tokio::test]
async fn an_expired_budget_rolls_back() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    // 5000 rows cannot finish inside the budget, so the deadline hits while the
    // transaction is open and the rollback path is the one that has to clean up.
    let rows = (0..5_000)
        .map(|index| {
            json!({
                "id": format!("h{index}"), "name": "Host", "hostname": "h.example", "username": "root"
            })
        })
        .collect::<Vec<_>>();
    let error = run_import(&pool, &merge_hosts(json!(rows)), Duration::from_millis(5))
        .await
        .expect_err("an expired budget must not commit");
    assert!(
        matches!(error, ImportError::Timeout(_)),
        "unexpected error: {error}"
    );
    assert_eq!(count(&pool, "hosts").await, 0);
}

// (d) A ROLLBACK that fails must close the connection, never release it.
//
// A released connection keeps the open transaction and every later statement of
// an unrelated caller would run inside it. The failure is injected at the
// rollback seam and the release is observed on the pool's own hook, so the
// assertion is about the connection actually going back, not about intent.
#[tokio::test(flavor = "current_thread")]
async fn a_failed_rollback_closes_the_connection_instead_of_returning_it() {
    let (_dir, pool, released) = probed_pool().await;
    // Drain the releases left over from schema setup before counting.
    settle().await;
    let failing = payload(json!({
        "mergeMode": "merge",
        "hosts": [
            { "id": "h1", "name": "First", "hostname": "a.example", "username": "root" },
            // hosts.name is NOT NULL: binding a missing name fails this statement.
            { "id": "h2", "hostname": "b.example", "username": "root" }
        ]
    }));

    // Control: the same failure with a working rollback returns the connection,
    // which is what makes the negative assertion below meaningful.
    let before = released.load(Ordering::SeqCst);
    let rolled_back = run_import(&pool, &failing, BUDGET)
        .await
        .expect_err("a NOT NULL violation must fail the import");
    settle().await;
    assert!(
        matches!(rolled_back, ImportError::RolledBack(_)),
        "unexpected error: {rolled_back}"
    );
    assert_eq!(
        released.load(Ordering::SeqCst),
        before + 1,
        "a clean rollback must hand the connection back to the pool"
    );
    assert_eq!(
        wait_for_idle(&pool, 1).await,
        1,
        "the connection is reusable after a rollback"
    );

    // The defect: the rollback cannot run, so the transaction stays open.
    fault_injection::fail_next_rollback();
    let before = released.load(Ordering::SeqCst);
    let poisoned = run_import(&pool, &failing, BUDGET)
        .await
        .expect_err("the import still fails");
    settle().await;
    fault_injection::clear();

    assert!(
        matches!(poisoned, ImportError::RolledBack(_)),
        "unexpected error: {poisoned}"
    );
    assert_eq!(
        released.load(Ordering::SeqCst),
        before,
        "a connection whose rollback failed must not be released to the pool"
    );
    // Give a (wrongly) returning connection time to show up before asserting
    // that none did; polling for zero would pass instantly and prove nothing.
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    settle().await;
    assert_eq!(
        pool.num_idle(),
        0,
        "no idle connection may survive an import that could not roll back"
    );
    assert_eq!(
        pool.size(),
        0,
        "the dirty connection must be closed, not parked in the pool"
    );

    // The pool still works, and nothing inherited the open transaction: a fresh
    // connection can open its own explicit transaction.
    let mut fresh = pool.acquire().await.expect("the pool opens a replacement");
    sqlx::query("BEGIN IMMEDIATE")
        .execute(&mut *fresh)
        .await
        .expect("a replacement connection is not inside a stale transaction");
    sqlx::query("ROLLBACK")
        .execute(&mut *fresh)
        .await
        .expect("rollback on the replacement");
    drop(fresh);
    assert_eq!(
        count(&pool, "hosts").await,
        0,
        "the failed import left no rows behind"
    );
}

// (e) A panic inside the transaction must not hand a dirty connection back.
//
// A panic unwinds out of the transaction body; without a catch the pooled connection
// is dropped while its transaction is still open, and the pool then hands it to the
// next caller with an unrelated transaction on it. The import catches the unwind and
// cleans up on the same path a failed statement takes, so this assertion is again
// about the connection actually going back, not about intent.
#[tokio::test(flavor = "current_thread")]
async fn a_panic_inside_the_transaction_does_not_return_a_dirty_connection() {
    let (_dir, pool, released) = probed_pool().await;
    settle().await;
    let before = released.load(Ordering::SeqCst);

    let single = merge_hosts(json!([
        { "id": "h1", "name": "First", "hostname": "a.example", "username": "root" }
    ]));

    fault_injection::fail_next_apply();
    let panicked = run_import(&pool, &single, BUDGET).await;
    fault_injection::clear();
    settle().await;

    let error = panicked.expect_err("an injected panic must fail the import");
    assert!(
        matches!(error, ImportError::Panicked(_)),
        "unexpected error: {error}"
    );
    assert_eq!(
        released.load(Ordering::SeqCst),
        before + 1,
        "the connection must go back to the pool after the transaction was rolled back"
    );
    assert_eq!(
        wait_for_idle(&pool, 1).await,
        1,
        "the connection is reusable after a caught panic"
    );

    // Nothing inherited the open transaction, and nothing was committed.
    let mut fresh = pool
        .acquire()
        .await
        .expect("the pool hands out its connection");
    sqlx::query("BEGIN IMMEDIATE")
        .execute(&mut *fresh)
        .await
        .expect("a returned connection is not inside a stale transaction");
    sqlx::query("ROLLBACK")
        .execute(&mut *fresh)
        .await
        .expect("rollback on the returned connection");
    drop(fresh);
    assert_eq!(
        count(&pool, "hosts").await,
        0,
        "a panicked import must not commit a row"
    );

    // The same connection still completes an import after the caught panic.
    let report = run_import(&pool, &single, BUDGET)
        .await
        .expect("a later import must succeed");
    assert_eq!(report.hosts, 1);
    assert_eq!(count(&pool, "hosts").await, 1);
}

// ============================================================================
// Phase 10.1 — the import security boundary.
//
// These are the tests that make "no import writes a secret" a property of the
// code rather than of a reviewer's memory. They assert on the persisted rows,
// not on the plan: a plan can be right while the SQL still binds a column.
// ============================================================================

/// One host row carrying plaintext, as a pre-Phase-10 backup has it.
fn legacy_host() -> serde_json::Value {
    json!({
        "id": "h-legacy", "name": "legacy", "hostname": "legacy.example", "port": 22,
        "username": "root", "auth_type": "password",
        "password": "legacy-plaintext",
        "private_key": "-----BEGIN OPENSSH PRIVATE KEY-----\nlegacy\n-----END OPENSSH PRIVATE KEY-----",
        "certificate": null, "created_at": 1, "updated_at": 2
    })
}

fn legacy_key() -> serde_json::Value {
    json!({
        "id": "k-legacy", "name": "legacy key", "key_type": "ed25519",
        "private_key": "-----BEGIN OPENSSH PRIVATE KEY-----\nkey\n-----END OPENSSH PRIVATE KEY-----",
        "public_key": "ssh-ed25519 AAAA", "certificate": null,
        "passphrase": "legacy-passphrase", "is_encrypted": 1,
        "created_at": 1, "updated_at": 2
    })
}

async fn secret_columns_are_empty(pool: &SqlitePool, table: &str, id: &str) {
    let columns: &[&str] = match table {
        "hosts" => &["password", "private_key"],
        _ => &["private_key", "passphrase"],
    };
    let row = sqlx::query(&format!(
        "SELECT {} FROM {} WHERE id = ?",
        columns.join(", "),
        table
    ))
    .bind(id)
    .fetch_one(pool)
    .await
    .expect("the imported row exists");
    for (index, column) in columns.iter().enumerate() {
        let value: Option<String> = row.try_get(index).expect("column is text or null");
        assert!(
            value.is_none(),
            "{table}.{column} must be NULL after import, found {value:?}"
        );
    }
}

#[tokio::test]
async fn a_legacy_backup_without_a_decision_is_refused_before_anything_is_written() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    let before = snapshot(&pool).await;

    let error = run_import(
        &pool,
        &payload(json!({
            "mergeMode": "merge",
            "hosts": [legacy_host()],
            "sshKeys": [legacy_key()],
        })),
        BUDGET,
    )
    .await
    .expect_err("a file with plaintext and no policy must be refused");

    match error {
        ImportError::Payload(PayloadError::SecretsNeedADecision {
            host_passwords,
            host_private_keys,
            ssh_key_private_keys,
            ssh_key_passphrases,
        }) => {
            assert_eq!(host_passwords, 1);
            assert_eq!(host_private_keys, 1);
            assert_eq!(ssh_key_private_keys, 1);
            assert_eq!(ssh_key_passphrases, 1);
        }
        other => panic!("unexpected error: {other}"),
    }

    assert_eq!(
        snapshot(&pool).await,
        before,
        "a refused import must leave every table untouched"
    );
}

#[tokio::test]
async fn discarding_secrets_imports_the_metadata_and_writes_no_secret_column() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;

    let report = run_import(
        &pool,
        &payload(json!({
            "mergeMode": "merge",
            "secrets": "discard",
            "hosts": [legacy_host()],
            "sshKeys": [legacy_key()],
        })),
        BUDGET,
    )
    .await
    .expect("discard is an explicit decision and must import");

    assert_eq!(report.hosts, 1);
    assert_eq!(report.ssh_keys, 1);
    secret_columns_are_empty(&pool, "hosts", "h-legacy").await;
    secret_columns_are_empty(&pool, "ssh_keys", "k-legacy").await;

    // The row is metadata only; no reference may claim a credential exists.
    let reference: Option<String> = sqlx::query("SELECT credential_ref FROM hosts WHERE id = ?")
        .bind("h-legacy")
        .fetch_one(&pool)
        .await
        .expect("row")
        .try_get(0)
        .expect("text");
    assert!(
        reference.is_none(),
        "a discarded host must not claim a credential"
    );

    // The user is told which rows need a credential again, with the kinds and no
    // secret material.
    let rebind = &report.credentials_needing_rebind;
    assert_eq!(rebind.len(), 2);
    let host = rebind
        .iter()
        .find(|item| item.resource == "host")
        .expect("the host is listed");
    assert_eq!(host.id, "h-legacy");
    assert_eq!(host.kinds, vec!["password", "privateKey"]);
    let key = rebind
        .iter()
        .find(|item| item.resource == "sshKey")
        .expect("the key is listed");
    assert_eq!(key.kinds, vec!["privateKey", "passphrase"]);

    let serialised = serde_json::to_string(&report).expect("the report serialises");
    assert!(!serialised.contains("legacy-plaintext"));
    assert!(!serialised.contains("legacy-passphrase"));
    assert!(!serialised.contains("BEGIN OPENSSH"));
}

#[tokio::test]
async fn an_import_with_no_secrets_carries_an_empty_secret_report() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;

    let report = run_import(&pool, &full_backup("merge"), BUDGET)
        .await
        .expect("a clean backup imports without a policy");

    assert_eq!(report.secrets.host_secrets.total(), 0);
    assert!(report.secrets.is_empty());
    assert!(report.credentials_needing_rebind.is_empty());
}

#[tokio::test]
async fn migrate_refuses_a_payload_that_still_carries_plaintext() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    let before = snapshot(&pool).await;

    let error = run_import(
        &pool,
        &payload(json!({
            "mergeMode": "merge",
            "secrets": "migrate",
            "hosts": [legacy_host()],
        })),
        BUDGET,
    )
    .await
    .expect_err("migrate with plaintext still present must be refused");

    assert!(
        matches!(
            error,
            ImportError::Payload(PayloadError::SecretNotMigrated { ref id }) if id == "h-legacy"
        ),
        "unexpected error: {error}"
    );
    assert_eq!(snapshot(&pool).await, before);
}

#[tokio::test]
async fn migrate_stores_the_bound_reference_and_never_the_files_own() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;

    let source_ref = serde_json::to_string(&json!({
        "kinds": ["password"], "provider": "vault"
    }))
    .expect("serialise");
    let bound_ref = serde_json::to_string(&json!({
        "kinds": ["password"], "provider": "vault"
    }))
    .expect("serialise");

    let report = run_import(
        &pool,
        &payload(json!({
            "mergeMode": "merge",
            "secrets": "migrate",
            "hosts": [{
                "id": "h-migrated", "name": "migrated", "hostname": "m.example",
                "port": 22, "username": "root", "auth_type": "password",
                // The file describes what the *source* device stored.
                "credential_ref": source_ref,
                // The frontend says what *this* device's vault now holds.
                "bound_credential_ref": bound_ref,
                "created_at": 1, "updated_at": 2
            }],
        })),
        BUDGET,
    )
    .await
    .expect("a fully migrated payload imports");

    secret_columns_are_empty(&pool, "hosts", "h-migrated").await;
    let stored: Option<String> = sqlx::query("SELECT credential_ref FROM hosts WHERE id = ?")
        .bind("h-migrated")
        .fetch_one(&pool)
        .await
        .expect("row")
        .try_get(0)
        .expect("text");
    assert!(
        stored.is_some(),
        "a migrated host keeps the reference this device's vault answers to"
    );
    assert_eq!(
        report.rebound_credentials, 1,
        "an explicit local rebind must be reported separately from a preserved reference"
    );
    // The migrated host is not reported as needing a rebind.
    assert!(report.credentials_needing_rebind.is_empty());
}

#[tokio::test]
async fn migrate_stores_a_bound_ssh_key_reference_and_counts_the_rebind() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    let source_ref = serde_json::to_string(&json!({
        "kinds": ["privateKey"], "provider": "vault"
    }))
    .expect("serialise");
    let bound_ref = serde_json::to_string(&json!({
        "kinds": ["privateKey"], "provider": "vault", "version": 2
    }))
    .expect("serialise");

    let report = run_import(
        &pool,
        &payload(json!({
            "mergeMode": "merge",
            "secrets": "migrate",
            "sshKeys": [{
                "id": "k-migrated", "name": "key", "key_type": "ed25519",
                "public_key": "pub",
                "credential_ref": source_ref,
                "bound_credential_ref": bound_ref,
                "created_at": 1, "updated_at": 2
            }],
        })),
        BUDGET,
    )
    .await
    .expect("import");

    let stored: Option<String> =
        sqlx::query_scalar("SELECT credential_ref FROM ssh_keys WHERE id = 'k-migrated'")
            .fetch_one(&pool)
            .await
            .expect("row");
    assert_eq!(
        stored.as_deref(),
        Some(r#"{"kinds":["privateKey"],"provider":"vault","version":2}"#)
    );
    assert_eq!(report.rebound_credentials, 1);
    assert!(report.credentials_needing_rebind.is_empty());
}

#[tokio::test]
async fn migrate_refuses_a_row_that_describes_a_credential_but_names_no_binding() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
    let before = snapshot(&pool).await;

    let source_ref = serde_json::to_string(&json!({
        "kinds": ["password"], "provider": "vault"
    }))
    .expect("serialise");

    let error = run_import(
        &pool,
        &payload(json!({
            "mergeMode": "merge",
            "secrets": "migrate",
            "hosts": [{
                "id": "h-half", "name": "half", "hostname": "h.example",
                "port": 22, "username": "root", "auth_type": "password",
                "credential_ref": source_ref,
                "created_at": 1, "updated_at": 2
            }],
        })),
        BUDGET,
    )
    .await
    .expect_err("a secret written to the vault with nothing pointing at it must be refused");

    assert!(
        matches!(
            error,
            ImportError::Payload(PayloadError::MissingBoundReference { ref id }) if id == "h-half"
        ),
        "unexpected error: {error}"
    );
    assert_eq!(snapshot(&pool).await, before);
}

#[tokio::test]
async fn migrate_refuses_a_malformed_bound_reference() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;

    for bad in [
        json!("not json"),
        json!("{\"kinds\":[],\"provider\":\"vault\"}"),
        json!("{\"kinds\":[\"password\"],\"provider\":\"keychain\"}"),
    ] {
        let error = run_import(
            &pool,
            &payload(json!({
                "mergeMode": "merge",
                "secrets": "migrate",
                "hosts": [{
                    "id": "h-bad", "name": "bad", "hostname": "b.example",
                    "port": 22, "username": "root", "auth_type": "password",
                    "bound_credential_ref": bad,
                    "created_at": 1, "updated_at": 2
                }],
            })),
            BUDGET,
        )
        .await
        .expect_err("a reference this build cannot honour must be refused");
        assert!(
            matches!(
                error,
                ImportError::Payload(PayloadError::MalformedBoundReference { .. })
            ),
            "unexpected error: {error}"
        );
    }
    assert_eq!(count(&pool, "hosts").await, 0);
}

#[tokio::test]
async fn an_unknown_policy_string_behaves_like_reject() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;

    let error = run_import(
        &pool,
        &payload(json!({
            "mergeMode": "merge",
            "secrets": "whatever-the-caller-thought",
            "hosts": [legacy_host()],
        })),
        BUDGET,
    )
    .await
    .expect_err("an unreadable policy must not be treated as permission");

    assert!(matches!(
        error,
        ImportError::Payload(PayloadError::SecretsNeedADecision { .. })
    ));
    assert_eq!(count(&pool, "hosts").await, 0);
}

#[tokio::test]
async fn replace_mode_does_not_drop_an_existing_secret_freed_row_into_a_secret_column() {
    let (_dir, pool) = test_pool(Duration::from_secs(1)).await;

    // An existing row whose secret already lives in the vault.
    run_import(
        &pool,
        &payload(json!({
            "mergeMode": "merge",
            "hosts": [{
                "id": "h1", "name": "old", "hostname": "old.example", "port": 22,
                "username": "root", "auth_type": "password", "created_at": 1, "updated_at": 1
            }],
        })),
        BUDGET,
    )
    .await
    .expect("seed row");

    // Replace mode rewrites the row from a legacy backup. The update statement has
    // no secret column either, so the plaintext cannot land.
    run_import(
        &pool,
        &payload(json!({
            "mergeMode": "replace",
            "secrets": "discard",
            "hosts": [{
                "id": "h1", "name": "new", "hostname": "new.example", "port": 22,
                "username": "root", "auth_type": "password",
                "password": "should-never-land",
                "private_key": "should-never-land-either",
                "created_at": 1, "updated_at": 2
            }],
        })),
        BUDGET,
    )
    .await
    .expect("replace import");

    secret_columns_are_empty(&pool, "hosts", "h1").await;
    let name: String = sqlx::query("SELECT name FROM hosts WHERE id = ?")
        .bind("h1")
        .fetch_one(&pool)
        .await
        .expect("row")
        .try_get(0)
        .expect("text");
    assert_eq!(name, "new", "the rest of the replace still applies");
}

// WP3 — a replace import must not destroy a credential the target can still use.
//
// `HOST_UPDATE` sets `credential_ref = ?` unconditionally, and `imported_ref_arg`
// yields `SqlArg::Null` whenever the file carries no usable *bound* reference. The
// source device's own `credential_ref` is a description of a vault this device
// cannot open, so it is rightly never stored. But writing NULL over a row that
// already had a working reference is a different act: it deletes a credential the
// user could still connect with, and nothing in the report says it happened.
//
// These tests drive the real SQLite import path, not the payload parser.
mod credential_preservation {
    use super::*;

    /// A target row that already holds a reference this device can use.
    async fn seed_host_with_credential(pool: &SqlitePool) {
        sqlx::query(
            "INSERT INTO hosts (id, name, hostname, port, username, auth_type, \
             password, private_key, certificate, credential_ref, group_id, is_favorite, \
             color, tags, port_forwards, startup_command, environment, jump_host_id, \
             jump_host_auth_type, agent_forwarding, shell_integration, \
             created_at, updated_at) \
             VALUES ('h1', 'Existing', 'old.example', 22, 'root', 'password', \
             NULL, NULL, NULL, ?, NULL, 0, NULL, NULL, '[]', NULL, NULL, NULL, NULL, 0, 'off', 1, 1)",
        )
        .bind(r#"{"kinds":["password"],"provider":"vault","version":3}"#)
        .execute(pool)
        .await
        .expect("seed host");
    }

    async fn stored_ref(pool: &SqlitePool, id: &str) -> Option<String> {
        sqlx::query_scalar::<_, Option<String>>("SELECT credential_ref FROM hosts WHERE id = ?")
            .bind(id)
            .fetch_one(pool)
            .await
            .expect("read ref")
    }

    /// A replace payload for h1 that carries no bound reference at all — the
    /// shape a backup from another device has when it never had a bindable secret.
    fn replace_without_bound_ref() -> ImportPayload {
        payload(json!({
            "mergeMode": "replace",
            "now": 9_000,
            "hosts": [{
                "id": "h1", "name": "Renamed", "hostname": "old.example", "port": 22,
                "username": "root", "auth_type": "password"
            }]
        }))
    }

    fn replace_with_different_target() -> ImportPayload {
        payload(json!({
            "mergeMode": "replace",
            "now": 9_000,
            "hosts": [{
                "id": "h1", "name": "Renamed", "hostname": "new.example", "port": 22,
                "username": "root", "auth_type": "password"
            }]
        }))
    }

    #[tokio::test]
    async fn replace_same_id_different_target_drops_the_local_reference() {
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        seed_host_with_credential(&pool).await;
        let report = run_import(&pool, &replace_with_different_target(), BUDGET)
            .await
            .expect("replace import");
        assert_eq!(
            stored_ref(&pool, "h1").await,
            None,
            "a different target under the same id must not inherit the local credential"
        );
        assert_eq!(report.identity_conflicts.len(), 1);
        assert_eq!(report.cleared_references, 1);
        assert_eq!(report.preserved_credentials, 0);
        assert!(report
            .credentials_needing_rebind
            .iter()
            .any(|row| row.id == "h1"));
        assert_eq!(
            report
                .credentials_needing_rebind
                .iter()
                .filter(|row| row.id == "h1")
                .count(),
            1,
            "the source-ref and identity-conflict paths must report one row, not two"
        );
    }

    #[tokio::test]
    async fn replace_same_id_different_target_ignores_a_supplied_bound_reference() {
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        seed_host_with_credential(&pool).await;
        let replacement = payload(json!({
            "mergeMode": "replace",
            "now": 9_000,
            "hosts": [{
                "id": "h1", "name": "Renamed", "hostname": "new.example", "port": 22,
                "username": "root", "auth_type": "password",
                "bound_credential_ref": r#"{"kinds":["password"],"provider":"vault","version":3}"#
            }]
        }));
        let report = run_import(&pool, &replacement, BUDGET)
            .await
            .expect("replace import");
        assert_eq!(
            stored_ref(&pool, "h1").await,
            None,
            "a different target must not inherit the saved host's local credential"
        );
        assert_eq!(report.cleared_references, 1);
        assert_eq!(report.rebound_credentials, 0);
    }

    #[tokio::test]
    async fn replace_keeps_a_working_reference_when_the_file_has_none() {
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        seed_host_with_credential(&pool).await;

        let report = run_import(&pool, &replace_without_bound_ref(), BUDGET)
            .await
            .expect("replace import");

        // The rename still applies — this is about the credential, not the row.
        let name: String = sqlx::query_scalar("SELECT name FROM hosts WHERE id = 'h1'")
            .fetch_one(&pool)
            .await
            .expect("row");
        assert_eq!(name, "Renamed");

        let ref_after = stored_ref(&pool, "h1").await;
        assert_eq!(
            ref_after.as_deref(),
            Some(r#"{"kinds":["password"],"provider":"vault","version":3}"#),
            "replace deleted a credential reference this device could still use"
        );

        // And the report must say the credential was kept, so the user is not
        // left believing the backup replaced everything.
        assert!(
            report.preserved_credentials > 0,
            "the import report did not record that an existing credential was kept"
        );
        assert_eq!(report.cleared_references, 0);
        assert_eq!(report.rebound_credentials, 0);
    }

    #[tokio::test]
    async fn replace_still_applies_a_bound_reference_the_file_does_carry() {
        // The other direction: when the file *does* carry a bound reference, it is
        // the intended value and must win. A fix that simply refuses to write the
        // column would break the legitimate case.
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        seed_host_with_credential(&pool).await;

        let with_bound = payload(json!({
            "mergeMode": "replace",
            "now": 9_000,
            "hosts": [{
                "id": "h1", "name": "Renamed", "hostname": "old.example", "port": 22,
                "username": "root", "auth_type": "password",
                "bound_credential_ref": r#"{"kinds":["password"],"provider":"vault","version":7}"#
            }]
        }));
        let report = run_import(&pool, &with_bound, BUDGET)
            .await
            .expect("replace import");

        assert_eq!(
            stored_ref(&pool, "h1").await.as_deref(),
            Some(r#"{"kinds":["password"],"provider":"vault","version":7}"#),
            "an explicit bound reference must still be applied"
        );
        assert_eq!(report.rebound_credentials, 1);
    }

    #[tokio::test]
    async fn identity_file_path_survives_an_export_import_round_trip() {
        /*
         * DDQ15 — the export used to drop this column, and a host imported from an
         * `~/.ssh/config` has **no credential and no key material**: the path is its
         * whole authentication story. After a round trip such a host had neither and
         * could not connect — and it did not appear in the rebind report either,
         * because that report is keyed on `credential_ref`.
         *
         * The assertion reads the column back from SQLite; "the import reported
         * success" is not evidence that the value landed.
         */
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        let with_path = payload(json!({
            "mergeMode": "merge",
            "now": 9_000,
            "hosts": [{
                "id": "imported-1", "name": "from-config", "hostname": "cfg.example",
                "port": 22, "username": "me", "auth_type": "key",
                "identity_file_path": "~/.ssh/id_ed25519"
            }]
        }));
        run_import(&pool, &with_path, BUDGET).await.expect("import");

        let stored: Option<String> =
            sqlx::query_scalar("SELECT identity_file_path FROM hosts WHERE id = 'imported-1'")
                .fetch_one(&pool)
                .await
                .expect("row");
        assert_eq!(
            stored.as_deref(),
            Some("~/.ssh/id_ed25519"),
            "the imported host lost the only thing that tells it how to authenticate"
        );
    }

    #[tokio::test]
    async fn replace_keeps_a_target_resolved_identity_path_when_the_file_has_none() {
        /*
         * The COALESCE rule, mirroring `credential_ref`: a file that carries no path must
         * not wipe the one this device already resolved. A plain assignment here would
         * make a replace-import silently un-configure every imported host.
         */
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        sqlx::query(
            "INSERT INTO hosts (id, name, hostname, port, username, auth_type, identity_file_path)              VALUES ('h-path', 'local', 'x.example', 22, 'me', 'key', '~/.ssh/local_key')",
        )
        .execute(&pool)
        .await
        .expect("seed");

        let replacement = payload(json!({
            "mergeMode": "replace",
            "now": 9_000,
            "hosts": [{
                "id": "h-path", "name": "renamed", "hostname": "x.example", "port": 22,
                "username": "me", "auth_type": "key"
            }]
        }));
        run_import(&pool, &replacement, BUDGET)
            .await
            .expect("replace");

        let stored: Option<String> =
            sqlx::query_scalar("SELECT identity_file_path FROM hosts WHERE id = 'h-path'")
                .fetch_one(&pool)
                .await
                .expect("row");
        assert_eq!(stored.as_deref(), Some("~/.ssh/local_key"));
    }

    #[tokio::test]
    async fn merge_never_touches_an_existing_row() {
        // Merge already skips existing rows entirely. Pinned so a future change to
        // `upsert` cannot make merge start overwriting credentials by accident.
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        seed_host_with_credential(&pool).await;

        let merge = payload(json!({
            "mergeMode": "merge",
            "now": 9_000,
            "hosts": [{
                "id": "h1", "name": "Renamed", "hostname": "new.example", "port": 22,
                "username": "root", "auth_type": "password"
            }]
        }));
        run_import(&pool, &merge, BUDGET)
            .await
            .expect("merge import");

        let name: String = sqlx::query_scalar("SELECT name FROM hosts WHERE id = 'h1'")
            .fetch_one(&pool)
            .await
            .expect("row");
        assert_eq!(name, "Existing", "merge must not rewrite an existing row");
        assert_eq!(
            stored_ref(&pool, "h1").await.as_deref(),
            Some(r#"{"kinds":["password"],"provider":"vault","version":3}"#)
        );
    }

    #[tokio::test]
    async fn replace_keeps_an_ssh_key_reference_too() {
        // The same statement shape exists for ssh_keys; the same defect would be
        // there, and a fix that only covered `hosts` would leave it.
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        sqlx::query(
            "INSERT INTO ssh_keys (id, name, key_type, private_key, public_key, certificate, \
             passphrase, credential_ref, is_encrypted, created_at, updated_at) \
             VALUES ('k1', 'Existing', 'ed25519', NULL, 'pub', NULL, NULL, ?, 0, 1, 1)",
        )
        .bind(r#"{"kinds":["privateKey"],"provider":"vault","version":5}"#)
        .execute(&pool)
        .await
        .expect("seed key");

        let replace = payload(json!({
            "mergeMode": "replace",
            "now": 9_000,
            "sshKeys": [{ "id": "k1", "name": "Renamed", "key_type": "ed25519", "public_key": "pub" }]
        }));
        let report = run_import(&pool, &replace, BUDGET)
            .await
            .expect("replace import");

        let ref_after = sqlx::query_scalar::<_, Option<String>>(
            "SELECT credential_ref FROM ssh_keys WHERE id = 'k1'",
        )
        .fetch_one(&pool)
        .await
        .expect("read key ref");
        assert_eq!(
            ref_after.as_deref(),
            Some(r#"{"kinds":["privateKey"],"provider":"vault","version":5}"#),
            "replace deleted an ssh key credential reference"
        );
        assert_eq!(report.preserved_credentials, 1);
        assert_eq!(report.rebound_credentials, 0);
    }

    #[tokio::test]
    async fn replace_same_key_id_different_public_key_drops_the_reference() {
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        sqlx::query(
            "INSERT INTO ssh_keys (id, name, key_type, private_key, public_key, certificate, \
             passphrase, credential_ref, is_encrypted, created_at, updated_at) \
             VALUES ('k1', 'Existing', 'ed25519', NULL, 'pub', NULL, NULL, ?, 0, 1, 1)",
        )
        .bind(r#"{"kinds":["privateKey"],"provider":"vault","version":5}"#)
        .execute(&pool)
        .await
        .expect("seed key");
        let replace = payload(json!({
            "mergeMode": "replace",
            "now": 9_000,
            "sshKeys": [{
                "id": "k1", "name": "Renamed", "key_type": "ed25519", "public_key": "pub2",
                "bound_credential_ref": r#"{"kinds":["privateKey"],"provider":"vault","version":5}"#
            }]
        }));
        let report = run_import(&pool, &replace, BUDGET)
            .await
            .expect("replace import");
        let ref_after = sqlx::query_scalar::<_, Option<String>>(
            "SELECT credential_ref FROM ssh_keys WHERE id = 'k1'",
        )
        .fetch_one(&pool)
        .await
        .expect("read key ref");
        assert_eq!(ref_after, None);
        assert_eq!(report.identity_conflicts.len(), 1);
        assert_eq!(report.cleared_references, 1);
        assert_eq!(report.rebound_credentials, 0);
    }
}

// WP3 — a reference this build cannot read is still a credential that was there.
//
// `rebind_list` only pushed a row when it could name the kinds. An unknown
// provider or a damaged reference yields an empty kind list, so those hosts were
// never reported: the import completed, said nothing, and the user found out only
// when the connection failed with no stored credential.
mod rebind_reporting {
    use super::*;

    fn rebind_ids(report: &crate::db_import::writer::ImportReport) -> Vec<String> {
        report
            .credentials_needing_rebind
            .iter()
            .map(|r| r.id.clone())
            .collect()
    }

    #[tokio::test]
    async fn an_unknown_provider_is_reported_not_silently_dropped() {
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        let backup = payload(json!({
            "mergeMode": "merge",
            "now": 9_000,
            "hosts": [{
                "id": "h1", "name": "From a newer build", "hostname": "n.example",
                "port": 22, "username": "root", "auth_type": "password",
                "credential_ref": r#"{"kinds":["password"],"provider":"system-keychain","version":1}"#
            }]
        }));

        let report = run_import(&pool, &backup, BUDGET).await.expect("import");

        assert!(
            rebind_ids(&report).contains(&"h1".to_string()),
            "a host whose stored credential this build cannot name must be reported \
             as needing a rebind; the report was {:?}",
            report.credentials_needing_rebind
        );
    }

    #[tokio::test]
    async fn a_damaged_reference_is_reported_too() {
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        let backup = payload(json!({
            "mergeMode": "merge",
            "now": 9_000,
            "hosts": [{
                "id": "h2", "name": "Damaged", "hostname": "d.example",
                "port": 22, "username": "root", "auth_type": "password",
                "credential_ref": "{\"kinds\":["
            }]
        }));

        let report = run_import(&pool, &backup, BUDGET).await.expect("import");
        assert!(
            rebind_ids(&report).contains(&"h2".to_string()),
            "a damaged credential reference must be reported; got {:?}",
            report.credentials_needing_rebind
        );
    }

    #[tokio::test]
    async fn an_ssh_key_reference_is_reported() {
        // The ssh-key loop only looked at plaintext columns, but a vault-backed
        // key has none — so exactly the keys that needed rebinding were the ones
        // it never reported.
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        let backup = payload(json!({
            "mergeMode": "merge",
            "now": 9_000,
            "sshKeys": [{
                "id": "k1", "name": "Vault key", "key_type": "ed25519",
                "public_key": "pub",
                "credential_ref": r#"{"kinds":["privateKey"],"provider":"vault","version":2}"#
            }]
        }));

        let report = run_import(&pool, &backup, BUDGET).await.expect("import");
        let keys: Vec<&str> = report
            .credentials_needing_rebind
            .iter()
            .filter(|r| r.resource == "sshKey")
            .map(|r| r.id.as_str())
            .collect();
        assert!(
            keys.contains(&"k1"),
            "a vault-backed ssh key must be reported as needing a rebind; got {:?}",
            report.credentials_needing_rebind
        );
    }

    #[tokio::test]
    async fn a_host_with_no_credential_is_not_reported() {
        // The inverse: a host that never stored anything must not be listed as
        // needing a rebind, or the prompt becomes noise the user learns to ignore.
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        let backup = payload(json!({
            "mergeMode": "merge",
            "now": 9_000,
            "hosts": [{
                "id": "h3", "name": "Agent host", "hostname": "a.example",
                "port": 22, "username": "root", "auth_type": "agent"
            }]
        }));

        let report = run_import(&pool, &backup, BUDGET).await.expect("import");
        assert!(
            !rebind_ids(&report).contains(&"h3".to_string()),
            "a host with no stored credential must not need a rebind"
        );
    }

    #[tokio::test]
    async fn a_newer_reference_is_reported_and_never_copied_into_sqlite() {
        let (_dir, pool) = test_pool(Duration::from_secs(1)).await;
        sqlx::query(
            "INSERT INTO hosts (id, name, hostname, port, username, auth_type, credential_ref) \
             VALUES ('h-local', 'Local', 'old.example', 22, 'root', 'password', ?)",
        )
        .bind(r#"{"kinds":["password"],"provider":"vault","version":2}"#)
        .execute(&pool)
        .await
        .expect("seed local");
        let backup = payload(json!({
            "mergeMode": "merge",
            "now": 9_000,
            "hosts": [
                {
                    "id": "h-local", "name": "Source copy", "hostname": "new.example",
                    "port": 22, "username": "root", "auth_type": "password",
                    "credential_ref": r#"{"formatVersion":2,"kinds":["password"],"profileId":"other","provider":"system-keychain","version":1}"#
                },
                {
                    "id": "h-newer", "name": "Newer", "hostname": "n.example",
                    "port": 22, "username": "root", "auth_type": "password",
                    "credential_ref": r#"{"formatVersion":99,"kinds":["password"],"provider":"vault","version":1}"#
                }
            ]
        }));

        let report = run_import(&pool, &backup, BUDGET).await.expect("import");

        let local: Option<String> =
            sqlx::query_scalar("SELECT credential_ref FROM hosts WHERE id = 'h-local'")
                .fetch_one(&pool)
                .await
                .expect("local ref");
        assert_eq!(
            local.as_deref(),
            Some(r#"{"kinds":["password"],"provider":"vault","version":2}"#),
            "an old build's merge import must not copy a newer device reference"
        );
        let newer: Option<String> =
            sqlx::query_scalar("SELECT credential_ref FROM hosts WHERE id = 'h-newer'")
                .fetch_one(&pool)
                .await
                .expect("newer ref");
        assert_eq!(
            newer, None,
            "a source-device reference is a hint, never a binding"
        );
        assert!(
            rebind_ids(&report).contains(&"h-newer".to_string()),
            "the unreadable newer reference must be reported so the user can rebind"
        );
    }
}

// WP4 — cross-version behaviour.
//
// The frontend refuses a reference above `MAX_SUPPORTED_VERSION` (1e9) with
// `unsupported-version`. This import path had no such ceiling, so a file written by
// a "future" build could put a reference into the column that the very same app
// then cannot read: the import succeeds, and the host is permanently unreadable
// until the user re-saves it.
//
// The ceiling is duplicated here on purpose. It is a wire-format boundary, and the
// two sides must agree about what they will accept.
mod version_ceiling {
    use super::*;
    use serde_json::Value;

    const MAX_SUPPORTED_VERSION: u64 = 1_000_000_000;

    fn ref_with_version(version: u64) -> String {
        format!(r#"{{"kinds":["password"],"provider":"vault","version":{version}}}"#)
    }

    #[test]
    fn a_version_at_the_ceiling_is_accepted() {
        let value = Value::String(ref_with_version(MAX_SUPPORTED_VERSION));
        let parsed = parse_bound_ref(Some(&value)).expect("ceiling is still supported");
        assert!(parsed.contains(&MAX_SUPPORTED_VERSION.to_string()));
    }

    #[test]
    fn a_version_above_the_ceiling_is_refused() {
        let value = Value::String(ref_with_version(MAX_SUPPORTED_VERSION + 1));
        assert!(
            parse_bound_ref(Some(&value)).is_none(),
            "a reference this build cannot resolve must not be written to the column"
        );
    }
}
