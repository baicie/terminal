//! Single-transaction backup import (Phase 8, P8.2).
//!
//! `tauri-plugin-sql` registers no transaction command, and every statement the
//! frontend sends through `execute` acquires its own pooled connection, so a
//! `BEGIN` sent from JavaScript never brackets the statements that follow it.
//! This command reuses the very pool the plugin registered and runs the whole
//! import on one acquired connection inside one `BEGIN IMMEDIATE` transaction.
//!
//! It also owns the pre-migration snapshot (`backup.rs`): the frontend asks for a
//! verified `VACUUM INTO` copy through this module before it rewrites the schema, and
//! stops when that copy cannot be produced.

mod backup;
mod payload;
pub mod secrets;
#[cfg(test)]
mod tests;
mod writer;

#[cfg(test)]
pub(crate) use backup::snapshot_before_migration;
pub use backup::{backup_database_before_migration, snapshot_to};
pub use payload::ImportPayload;
#[allow(unused_imports)]
pub use secrets::{ImportSecretReport, SecretCount};
pub use writer::ImportReport;

use std::time::Duration;

use sqlx::{Pool, Sqlite};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_sql::{DbInstances, DbPool};

/// Key the plugin stores the application database under.
pub const DB_KEY: &str = "sqlite:terminal.db";

/// Budget for one import, from `BEGIN` through `COMMIT`.
pub const IMPORT_BUDGET: Duration = Duration::from_secs(30);

/// Imports a backup inside one transaction on the plugin's own pool.
#[tauri::command]
pub async fn import_backup_data<R: Runtime>(
    app: AppHandle<R>,
    payload: ImportPayload,
) -> Result<ImportReport, String> {
    let pool = sqlite_pool(&app).await?;
    writer::run_import(&pool, &payload, IMPORT_BUDGET)
        .await
        .map_err(|error| error.to_string())
}

/// The plugin's own pool for the application database.
///
/// Reuse rather than open a second pool: every backend feature that reads the
/// application database has to serialize against the same connections the frontend's
/// `execute` calls use, or two writers disagree about what the file contains.
pub(crate) async fn application_pool<R: Runtime>(
    app: &AppHandle<R>,
) -> Result<Pool<Sqlite>, String> {
    sqlite_pool(app).await
}

/// Reuse the plugin's loaded pool instead of opening a second one: the import
/// must serialize against the same connections the rest of the app writes on.
pub(crate) async fn sqlite_pool<R: Runtime>(app: &AppHandle<R>) -> Result<Pool<Sqlite>, String> {
    let instances = app.state::<DbInstances>();
    let guard = instances.0.read().await;
    let entry = guard
        .get(DB_KEY)
        .ok_or_else(|| format!("database `{DB_KEY}` is not loaded by the sql plugin"))?;
    sqlite_pool_of(entry)
        .cloned()
        .ok_or_else(|| format!("database `{DB_KEY}` is not a sqlite pool"))
}

/// `DbPool` only carries the sqlite variant in this build, so the catch-all arm
/// is unreachable here; it stays for the non-sqlite feature combinations.
#[allow(unreachable_patterns)]
fn sqlite_pool_of(entry: &DbPool) -> Option<&Pool<Sqlite>> {
    match entry {
        DbPool::Sqlite(pool) => Some(pool),
        _ => None,
    }
}

/// How long a pool gets to hand its connections back before the caller is told it could not.
pub(crate) const POOL_CLOSE_BUDGET: Duration = Duration::from_secs(30);

/// Close the plugin's pool for the application database, releasing the OS file handle.
///
/// ## Why a restore needs this
///
/// `user_restore` replaces `terminal.db` and deletes its `-wal`/`-shm` sidecars. Every
/// connection in this pool holds those files open for the whole life of the process, and
/// the two platforms disagree about what that means:
///
///   * on Windows, `remove_file` on an open file fails with `ERROR_SHARING_VIOLATION`
///     ("os error 32"), so the restore could never commit there — measured on
///     `windows-latest`, and the reason this function exists;
///   * on macOS and Linux `unlink` succeeds against an open file, so the restore "worked"
///     while the pool kept reading and writing the **replaced inode**: every query after
///     a restore saw the pre-restore data, and every write went to a file nothing would
///     ever read again.
///
/// The second is the more dangerous one precisely because no platform reported it.
///
/// The pool is left in the map, closed. A later `Database.load` from the frontend inserts
/// a fresh pool over the same key, which is how the restarted app reattaches.
pub(crate) async fn close_application_pool<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let instances = app.state::<DbInstances>();
    /*
     * Clone the pool and drop the map guard before awaiting: `Pool::close` waits for every
     * connection to be returned, and a read guard held across that wait would block the
     * plugin's own `load` (a writer) if the frontend tried to reconnect meanwhile.
     */
    let pool = {
        let guard = instances.0.read().await;
        guard.get(DB_KEY).and_then(sqlite_pool_of).cloned()
    };
    let Some(pool) = pool else {
        // Nothing loaded is not a failure: there is no handle to release.
        return Ok(());
    };
    if pool.is_closed() {
        return Ok(());
    }
    match tokio::time::timeout(POOL_CLOSE_BUDGET, pool.close()).await {
        Ok(()) => Ok(()),
        Err(_) => Err(format!(
            "the database pool did not hand its connections back within {} ms, so the files \
             cannot be replaced safely",
            POOL_CLOSE_BUDGET.as_millis()
        )),
    }
}

/// Whether the application pool is already closed.
///
/// A restore closes the pool before it copies or swaps anything. If a later step fails,
/// the frontend's cached `Database` still points at that closed pool and every query
/// through it will fail. The panel asks this command after an error and drops the cache
/// only when the answer is true; a restore refused before the close leaves the live
/// connection untouched.
#[tauri::command]
pub async fn database_pool_is_closed<R: Runtime>(app: AppHandle<R>) -> Result<bool, String> {
    let instances = app.state::<DbInstances>();
    let guard = instances.0.read().await;
    let Some(pool) = guard.get(DB_KEY).and_then(sqlite_pool_of) else {
        return Ok(true);
    };
    Ok(pool.is_closed())
}
