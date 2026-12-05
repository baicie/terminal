//! The single-transaction writer behind `import_backup_data`.
//!
//! One pooled connection is acquired once, `BEGIN IMMEDIATE` runs on it, every
//! statement runs on that same connection, and `COMMIT` closes the batch. The
//! statements never travel over IPC: the SQL below is the whole surface, values
//! are bound as parameters, and the frontend cannot name a table or a column.

use std::panic::AssertUnwindSafe;
use std::time::{Duration, Instant};

use futures::FutureExt;
use serde::Serialize;
use serde_json::Value;
use sqlx::pool::PoolConnection;
use sqlx::sqlite::{SqliteArguments, SqliteConnection};
use sqlx::{query::Query, Pool, Sqlite};
use tokio::sync::Mutex;

use super::payload::{parse_bound_ref_for, ImportPayload, PayloadError};
use super::secrets::{
    host_presence, imported_credential_ref, imported_credential_ref_for, ssh_key_presence,
    ImportSecretReport, ImportedCredentialRef,
};

/// Serializes imports across windows and entry points inside this process.
static IMPORT_LOCK: Mutex<()> = Mutex::const_new(());

/// Rows imported per table, matching `ImportStats` on the frontend, plus what the
/// import could not carry and what the user must do about it.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    pub groups: u64,
    pub hosts: u64,
    pub snippet_packages: u64,
    pub snippets: u64,
    pub ssh_keys: u64,
    pub known_hosts: u64,
    pub workspaces: u64,
    /// Hosts whose credential did not come across because the vault key belongs to
    /// another device. Each needs the user to set a password or key again.
    pub credentials_needing_rebind: Vec<NeedsRebind>,
    /// Secrets found in the file and what happened to them. Empty under a payload
    /// that carried none, which is the normal case for a Phase 10.1 export.
    pub secrets: ImportSecretReport,
    /// Rows whose existing credential reference was kept because the file had no
    /// usable one to replace it with.
    ///
    /// Without this count a replace import that overwrote a working reference with
    /// NULL looked identical to one that left it alone: the row was rewritten, the
    /// report said "hosts: 1", and the credential was simply gone.
    pub preserved_credentials: u64,
    /// Existing local references the user explicitly unbound by accepting a
    /// replace whose same ID now names a different target.
    pub cleared_references: u64,
    /// Rows whose credential was explicitly rebound to this device during the
    /// import (the `migrate` policy's verified bound reference).
    pub rebound_credentials: u64,
    /// Rows whose ID already existed for a different target identity. Replace mode
    /// must not keep the local credential pointer in that case.
    pub identity_conflicts: Vec<IdentityConflict>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct IdentityConflict {
    pub resource: &'static str,
    pub id: String,
    pub name: String,
    pub local_target: String,
    pub imported_target: String,
}

/// One host or key the user has to fix after an import.
///
/// Carries the kinds the source device stored so the UI can say "this host needs
/// its password again" instead of a generic "credentials missing".
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NeedsRebind {
    /// `host` or `sshKey`.
    pub resource: &'static str,
    pub id: String,
    pub name: String,
    pub kinds: Vec<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum ImportError {
    #[error(transparent)]
    Payload(#[from] PayloadError),
    #[error("import could not acquire a database connection: {0}")]
    Acquire(String),
    #[error("import could not start a transaction: {0}")]
    Begin(String),
    #[error("import was rolled back after {0}")]
    RolledBack(#[from] sqlx::Error),
    #[error("import commit failed after every statement succeeded: {0}")]
    Commit(String),
    #[error("import exceeded the {0:?} budget and was rolled back")]
    Timeout(Duration),
    #[error("import panicked inside its transaction and was rolled back: {0}")]
    Panicked(String),
}

/// The message of a caught unwind, for the error the import reports.
fn panic_message(payload: Box<dyn std::any::Any + Send>) -> String {
    if let Some(text) = payload.downcast_ref::<&str>() {
        return (*text).to_string();
    }
    if let Some(text) = payload.downcast_ref::<String>() {
        return text.clone();
    }
    "a panic without a message".to_string()
}

// Statement text. Table and column names live here and nowhere else.
//
// The host and ssh-key statements deliberately have **no** secret column:
// `password`, `private_key` and `passphrase` are absent from the SQL itself, not
// bound as NULL through a parameter. That is what makes the boundary structural
// rather than a convention — there is no placeholder a value could be passed
// through, so re-introducing one requires editing this SQL and the plan builder
// below, which the failure tests in `tests.rs` guard directly.
const BEGIN_IMMEDIATE: &str = "BEGIN IMMEDIATE";
const COMMIT: &str = "COMMIT";
const ROLLBACK: &str = "ROLLBACK";

const GROUP_EXISTS: &str = "SELECT id FROM groups WHERE id = ?";
const GROUP_INSERT: &str = "INSERT INTO groups (id, name, parent_id, color, inherit_settings, settings, \"order\") VALUES (?, ?, ?, ?, ?, ?, ?)";
const GROUP_UPDATE: &str = "UPDATE groups SET name = ?, parent_id = ?, color = ?, inherit_settings = ?, settings = ?, \"order\" = ? WHERE id = ?";

const HOST_EXISTS: &str = "SELECT id FROM hosts WHERE id = ?";
const HOST_IDENTITY: &str =
    "SELECT hostname, port, username, credential_ref FROM hosts WHERE id = ?";
const HOST_INSERT: &str = "INSERT INTO hosts (id, name, hostname, port, username, auth_type, password, private_key, certificate, credential_ref, group_id, is_favorite, color, tags, port_forwards, startup_command, environment, jump_host_id, jump_host_auth_type, agent_forwarding, shell_integration, identity_file_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
const HOST_UPDATE: &str = "UPDATE hosts SET name = ?, hostname = ?, port = ?, username = ?, auth_type = ?, password = NULL, private_key = NULL, certificate = ?, credential_ref = COALESCE(?, credential_ref), group_id = ?, is_favorite = ?, color = ?, tags = ?, port_forwards = ?, startup_command = ?, environment = ?, jump_host_id = ?, jump_host_auth_type = ?, agent_forwarding = ?, shell_integration = ?, identity_file_path = COALESCE(?, identity_file_path), updated_at = ? WHERE id = ?";
const HOST_UPDATE_IDENTITY_CHANGED: &str = "UPDATE hosts SET name = ?, hostname = ?, port = ?, username = ?, auth_type = ?, password = NULL, private_key = NULL, certificate = ?, credential_ref = ?, group_id = ?, is_favorite = ?, color = ?, tags = ?, port_forwards = ?, startup_command = ?, environment = ?, jump_host_id = ?, jump_host_auth_type = ?, agent_forwarding = ?, shell_integration = ?, identity_file_path = COALESCE(?, identity_file_path), updated_at = ? WHERE id = ?";

const SNIPPET_PACKAGE_EXISTS: &str = "SELECT id FROM snippet_packages WHERE id = ?";
const SNIPPET_PACKAGE_INSERT: &str =
    "INSERT INTO snippet_packages (id, name, description) VALUES (?, ?, ?)";
const SNIPPET_PACKAGE_UPDATE: &str =
    "UPDATE snippet_packages SET name = ?, description = ? WHERE id = ?";

const SNIPPET_EXISTS: &str = "SELECT id FROM snippets WHERE id = ?";
const SNIPPET_INSERT: &str = "INSERT INTO snippets (id, name, description, script, package_id, tags, variables) VALUES (?, ?, ?, ?, ?, ?, ?)";
const SNIPPET_UPDATE: &str =
    "UPDATE snippets SET name = ?, description = ?, script = ?, package_id = ?, tags = ?, variables = ? WHERE id = ?";

const SSH_KEY_EXISTS: &str = "SELECT id FROM ssh_keys WHERE id = ?";
const SSH_KEY_IDENTITY: &str =
    "SELECT key_type, public_key, credential_ref FROM ssh_keys WHERE id = ?";
const SSH_KEY_INSERT: &str = "INSERT INTO ssh_keys (id, name, key_type, private_key, public_key, certificate, passphrase, credential_ref, is_encrypted, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, NULL, ?, ?, ?, ?)";
const SSH_KEY_UPDATE: &str = "UPDATE ssh_keys SET name = ?, key_type = ?, private_key = NULL, public_key = ?, certificate = ?, passphrase = NULL, credential_ref = COALESCE(?, credential_ref), is_encrypted = ?, updated_at = ? WHERE id = ?";
const SSH_KEY_UPDATE_IDENTITY_CHANGED: &str = "UPDATE ssh_keys SET name = ?, key_type = ?, private_key = NULL, public_key = ?, certificate = ?, passphrase = NULL, credential_ref = ?, is_encrypted = ?, updated_at = ? WHERE id = ?";

const KNOWN_HOST_EXISTS: &str = "SELECT id FROM known_hosts WHERE hostname = ? AND port = ?";
const KNOWN_HOST_INSERT: &str =
    "INSERT INTO known_hosts (id, hostname, port, fingerprint, key_type, added_at) VALUES (?, ?, ?, ?, ?, ?)";
const KNOWN_HOST_UPDATE: &str = "UPDATE known_hosts SET fingerprint = ?, key_type = ?, added_at = ? WHERE hostname = ? AND port = ?";

const WORKSPACE_EXISTS: &str = "SELECT id FROM workspaces WHERE id = ?";
const WORKSPACE_INSERT: &str = "INSERT INTO workspaces (id, name, description, icon, color, \"order\", is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)";
const WORKSPACE_UPDATE: &str = "UPDATE workspaces SET name = ?, description = ?, icon = ?, color = ?, \"order\" = ?, is_active = ?, updated_at = ? WHERE id = ?";

const WORKSPACE_LAYOUT_UPSERT: &str =
    "INSERT OR REPLACE INTO workspace_layouts (workspace_id, layout_data) VALUES (?, ?)";

const SETTING_EXISTS: &str = "SELECT key AS id FROM settings WHERE key = ?";
const SETTING_UPSERT: &str = "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)";

/// One bound parameter.
#[derive(Debug, Clone)]
enum SqlArg {
    Null,
    Int(i64),
    Real(f64),
    Text(String),
}

/// JSON value to SQLite parameter. Arrays and objects become JSON text, which
/// is what the SQL plugin did with the same value.
fn arg(value: Option<&Value>) -> SqlArg {
    match value {
        None | Some(Value::Null) => SqlArg::Null,
        Some(Value::Bool(flag)) => SqlArg::Int(i64::from(*flag)),
        Some(Value::Number(number)) => match number.as_i64() {
            Some(integer) => SqlArg::Int(integer),
            None => SqlArg::Real(number.as_f64().unwrap_or_default()),
        },
        Some(Value::String(text)) => SqlArg::Text(text.clone()),
        Some(nested) => SqlArg::Text(nested.to_string()),
    }
}

/// `agent_forwarding`: only a true boolean or the number one enables it.
fn agent_forwarding(value: Option<&Value>) -> SqlArg {
    match value {
        Some(Value::Bool(true)) => SqlArg::Int(1),
        Some(Value::Number(number)) if number.as_f64() == Some(1.0) => SqlArg::Int(1),
        _ => SqlArg::Int(0),
    }
}

/// `shell_integration`: only an explicit bash/zsh keeps its value.
fn shell_integration(value: Option<&Value>) -> SqlArg {
    match value {
        Some(Value::String(name)) if name == "bash" || name == "zsh" => SqlArg::Text(name.clone()),
        _ => SqlArg::Text("off".to_string()),
    }
}

/// `settings.value`: strings verbatim, everything else re-serialised.
fn setting_value(value: &Value) -> SqlArg {
    match value {
        Value::String(text) => SqlArg::Text(text.clone()),
        other => SqlArg::Text(other.to_string()),
    }
}

fn bind<'q>(
    mut query: Query<'q, Sqlite, SqliteArguments<'q>>,
    args: &[SqlArg],
) -> Query<'q, Sqlite, SqliteArguments<'q>> {
    for argument in args {
        query = match argument {
            SqlArg::Null => query.bind(None::<String>),
            SqlArg::Int(value) => query.bind(*value),
            SqlArg::Real(value) => query.bind(*value),
            SqlArg::Text(text) => query.bind(text.clone()),
        };
    }
    query
}

async fn execute(
    conn: &mut SqliteConnection,
    sql: &'static str,
    args: &[SqlArg],
) -> Result<u64, sqlx::Error> {
    let query = bind(sqlx::query(sql), args);
    query
        .execute(&mut *conn)
        .await
        .map(|done| done.rows_affected())
}

async fn exists(
    conn: &mut SqliteConnection,
    sql: &'static str,
    args: &[SqlArg],
) -> Result<bool, sqlx::Error> {
    let query = bind(sqlx::query(sql), args);
    query
        .fetch_optional(&mut *conn)
        .await
        .map(|row| row.is_some())
}

/// The three statements one table needs for merge/replace handling.
struct Upsert {
    exists_sql: &'static str,
    exists_args: Vec<SqlArg>,
    insert_sql: &'static str,
    insert_args: Vec<SqlArg>,
    update_sql: &'static str,
    update_args: Vec<SqlArg>,
    /// Position of `credential_ref` in `update_args`, for the two tables whose
    /// update carries `credential_ref = COALESCE(?, …)`.
    ///
    /// When the file has no bound reference the statement leaves the target's own
    /// reference alone, so the row keeps a credential it can still use. That is the
    /// right behaviour, but it must be *reported*: otherwise a replace import looks
    /// like it replaced everything while silently keeping the old pointer.
    credential_arg_index: Option<usize>,
}

/// Inserts a missing row, updates an existing one in replace mode and counts
/// both; an existing row in merge mode is left alone and not counted.
async fn upsert(
    conn: &mut SqliteConnection,
    counter: &mut u64,
    preserved: &mut u64,
    replace: bool,
    plan: Upsert,
) -> Result<bool, ImportError> {
    if exists(conn, plan.exists_sql, &plan.exists_args).await? {
        if replace {
            // `COALESCE(?, credential_ref)` keeps the target's own reference when
            // the file has none. Count that, so the report cannot claim a complete
            // replacement while a credential was quietly carried over.
            if plan.credential_arg_is_null()
                && (plan.update_sql == HOST_UPDATE || plan.update_sql == SSH_KEY_UPDATE)
            {
                *preserved += 1;
            }
            execute(conn, plan.update_sql, &plan.update_args).await?;
            *counter += 1;
            return Ok(true);
        }
        Ok(false)
    } else {
        execute(conn, plan.insert_sql, &plan.insert_args).await?;
        *counter += 1;
        Ok(true)
    }
}

impl Upsert {
    /// Whether the `credential_ref` argument in `update_args` is absent.
    ///
    /// The plans put the reference at a fixed position, but rather than encode that
    /// index twice the plans record it explicitly via `credential_arg_index`.
    fn credential_arg_is_null(&self) -> bool {
        match self.credential_arg_index {
            Some(index) => matches!(self.update_args.get(index), Some(SqlArg::Null)),
            None => false,
        }
    }
}

fn group_plan(row: &super::payload::GroupRow) -> Upsert {
    let mut update_args = vec![
        arg(row.name.as_ref()),
        arg(row.parent_id.as_ref()),
        arg(row.color.as_ref()),
        arg(row.inherit_settings.as_ref()),
        arg(row.settings.as_ref()),
        arg(row.order.as_ref()),
    ];
    update_args.push(arg(row.id.as_ref()));
    Upsert {
        credential_arg_index: None,
        exists_sql: GROUP_EXISTS,
        exists_args: vec![arg(row.id.as_ref())],
        insert_sql: GROUP_INSERT,
        insert_args: vec![
            arg(row.id.as_ref()),
            arg(row.name.as_ref()),
            arg(row.parent_id.as_ref()),
            arg(row.color.as_ref()),
            arg(row.inherit_settings.as_ref()),
            arg(row.settings.as_ref()),
            arg(row.order.as_ref()),
        ],
        update_sql: GROUP_UPDATE,
        update_args,
    }
}

/// The `credential_ref` value an imported host is stored with.
///
/// Two inputs, never mixed:
///
/// - `bound_credential_ref` is the reference *this* build wrote when it moved the
///   secret into this device's vault. Only that one may be persisted.
/// - `credential_ref` came from the file and describes the *source* device's
///   vault. It is a fact for the migration prompt, never a value to store: the
///   target has a different master key, so the pointer would dangle.
fn imported_ref_arg(row: &super::payload::HostRow) -> SqlArg {
    match super::payload::parse_bound_ref(row.bound_credential_ref.as_ref()) {
        Some(reference) => SqlArg::Text(reference),
        None => SqlArg::Null,
    }
}

fn imported_key_ref_arg(row: &super::payload::SshKeyRow) -> SqlArg {
    match parse_bound_ref_for(
        row.bound_credential_ref.as_ref(),
        crate::credential_ref::CredentialResourceType::SshKey,
    ) {
        Some(reference) => SqlArg::Text(reference),
        None => SqlArg::Null,
    }
}

fn value_text(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        _ => String::new(),
    }
}

fn imported_kinds(value: Option<&Value>, resource: &str) -> Vec<String> {
    let parsed = if resource == "ssh-key" {
        imported_credential_ref_for(value, crate::credential_ref::CredentialResourceType::SshKey)
    } else {
        imported_credential_ref(value)
    };
    match parsed {
        ImportedCredentialRef::NeedsRebind { kinds } => kinds,
        ImportedCredentialRef::None => Vec::new(),
    }
}

fn target_label(hostname: &str, port: &str, username: &str) -> String {
    format!("{username}@{hostname}:{port}")
}

fn has_local_reference(raw: Option<String>) -> bool {
    raw.is_some_and(|value| !value.trim().is_empty())
}

fn report_needs_rebind(report: &mut ImportReport, row: NeedsRebind) {
    if report
        .credentials_needing_rebind
        .iter()
        .any(|existing| existing.resource == row.resource && existing.id == row.id)
    {
        return;
    }
    report.credentials_needing_rebind.push(row);
}

async fn host_identity_conflict(
    conn: &mut SqliteConnection,
    row: &super::payload::HostRow,
) -> Result<Option<(String, String, bool)>, ImportError> {
    let id = row_arg_string(row.id.as_ref());
    let existing: Option<(String, i64, String, Option<String>)> = sqlx::query_as(HOST_IDENTITY)
        .bind(id)
        .fetch_optional(&mut *conn)
        .await?;
    let Some((hostname, port, username, credential_ref)) = existing else {
        return Ok(None);
    };
    let imported = target_label(
        &value_text(row.hostname.as_ref()),
        &value_text(row.port.as_ref()),
        &value_text(row.username.as_ref()),
    );
    let local = target_label(&hostname, &port.to_string(), &username);
    if imported == local || value_text(row.hostname.as_ref()).is_empty() {
        Ok(None)
    } else {
        Ok(Some((local, imported, has_local_reference(credential_ref))))
    }
}

async fn ssh_key_identity_conflict(
    conn: &mut SqliteConnection,
    row: &super::payload::SshKeyRow,
) -> Result<Option<(String, String, bool)>, ImportError> {
    let id = row_arg_string(row.id.as_ref());
    let existing: Option<(Option<String>, Option<String>, Option<String>)> =
        sqlx::query_as(SSH_KEY_IDENTITY)
            .bind(id)
            .fetch_optional(&mut *conn)
            .await?;
    let Some((key_type, public_key, credential_ref)) = existing else {
        return Ok(None);
    };
    let imported_public = value_text(row.public_key.as_ref());
    let local_public = public_key.unwrap_or_default();
    if imported_public.is_empty() || local_public.is_empty() || imported_public == local_public {
        return Ok(None);
    }
    Ok(Some((
        key_type.unwrap_or_else(|| "stored key".into()),
        value_text(row.key_type.as_ref()),
        has_local_reference(credential_ref),
    )))
}

fn host_plan(row: &super::payload::HostRow, now: i64, drop_local_ref: bool) -> Upsert {
    let shared = || {
        vec![
            arg(row.name.as_ref()),
            arg(row.hostname.as_ref()),
            arg(row.port.as_ref()),
            arg(row.username.as_ref()),
            arg(row.auth_type.as_ref()),
            arg(row.certificate.as_ref()),
            imported_ref_arg(row),
            arg(row.group_id.as_ref()),
            arg(row.is_favorite.as_ref()),
            arg(row.color.as_ref()),
            arg(row.tags.as_ref()),
            arg(row.port_forwards.as_ref()),
            arg(row.startup_command.as_ref()),
            arg(row.environment.as_ref()),
            arg(row.jump_host_id.as_ref()),
            arg(row.jump_host_auth_type.as_ref()),
            agent_forwarding(row.agent_forwarding.as_ref()),
            shell_integration(row.shell_integration.as_ref()),
            // DDQ15 — a path, never material. COALESCE in the UPDATE keeps a target's
            // own resolved path when the file carries none, the same rule
            // `credential_ref` follows.
            arg(row.identity_file_path.as_ref()),
        ]
    };
    let mut insert_args = vec![arg(row.id.as_ref())];
    insert_args.extend(shared());
    insert_args.push(arg(row.created_at.as_ref()));
    insert_args.push(arg(row.updated_at.as_ref()));
    let mut update_args = shared();
    if drop_local_ref {
        // An identity conflict must never inherit any credential pointer, even
        // when a crafted file supplied a local-looking `bound_credential_ref`.
        update_args[6] = SqlArg::Null;
    }
    update_args.push(SqlArg::Int(now));
    update_args.push(arg(row.id.as_ref()));
    Upsert {
        // `imported_ref_arg` is the 7th element of `shared()`.
        credential_arg_index: Some(6),
        exists_sql: HOST_EXISTS,
        exists_args: vec![arg(row.id.as_ref())],
        insert_sql: HOST_INSERT,
        insert_args,
        update_sql: if drop_local_ref {
            HOST_UPDATE_IDENTITY_CHANGED
        } else {
            HOST_UPDATE
        },
        update_args,
    }
}

fn snippet_package_plan(row: &super::payload::SnippetPackageRow) -> Upsert {
    Upsert {
        credential_arg_index: None,
        exists_sql: SNIPPET_PACKAGE_EXISTS,
        exists_args: vec![arg(row.id.as_ref())],
        insert_sql: SNIPPET_PACKAGE_INSERT,
        insert_args: vec![
            arg(row.id.as_ref()),
            arg(row.name.as_ref()),
            arg(row.description.as_ref()),
        ],
        update_sql: SNIPPET_PACKAGE_UPDATE,
        update_args: vec![
            arg(row.name.as_ref()),
            arg(row.description.as_ref()),
            arg(row.id.as_ref()),
        ],
    }
}

fn snippet_plan(row: &super::payload::SnippetRow) -> Upsert {
    let shared = || {
        vec![
            arg(row.name.as_ref()),
            arg(row.description.as_ref()),
            arg(row.script.as_ref()),
            arg(row.package_id.as_ref()),
            arg(row.tags.as_ref()),
            arg(row.variables.as_ref()),
        ]
    };
    let mut insert_args = vec![arg(row.id.as_ref())];
    insert_args.extend(shared());
    let mut update_args = shared();
    update_args.push(arg(row.id.as_ref()));
    Upsert {
        credential_arg_index: None,
        exists_sql: SNIPPET_EXISTS,
        exists_args: vec![arg(row.id.as_ref())],
        insert_sql: SNIPPET_INSERT,
        insert_args,
        update_sql: SNIPPET_UPDATE,
        update_args,
    }
}

fn ssh_key_plan(row: &super::payload::SshKeyRow, now: i64, drop_local_ref: bool) -> Upsert {
    let shared = || {
        vec![
            arg(row.name.as_ref()),
            arg(row.key_type.as_ref()),
            arg(row.public_key.as_ref()),
            arg(row.certificate.as_ref()),
            imported_key_ref_arg(row),
            arg(row.is_encrypted.as_ref()),
        ]
    };
    let mut insert_args = vec![arg(row.id.as_ref())];
    insert_args.extend(shared());
    insert_args.push(arg(row.created_at.as_ref()));
    insert_args.push(arg(row.updated_at.as_ref()));
    let mut update_args = shared();
    if drop_local_ref {
        update_args[4] = SqlArg::Null;
    }
    update_args.push(SqlArg::Int(now));
    update_args.push(arg(row.id.as_ref()));
    Upsert {
        // `imported_key_ref_arg` is the 5th element of the ssh key arg list.
        credential_arg_index: Some(4),
        exists_sql: SSH_KEY_EXISTS,
        exists_args: vec![arg(row.id.as_ref())],
        insert_sql: SSH_KEY_INSERT,
        insert_args,
        update_sql: if drop_local_ref {
            SSH_KEY_UPDATE_IDENTITY_CHANGED
        } else {
            SSH_KEY_UPDATE
        },
        update_args,
    }
}

fn known_host_plan(row: &super::payload::KnownHostRow) -> Upsert {
    Upsert {
        credential_arg_index: None,
        exists_sql: KNOWN_HOST_EXISTS,
        exists_args: vec![arg(row.hostname.as_ref()), arg(row.port.as_ref())],
        insert_sql: KNOWN_HOST_INSERT,
        insert_args: vec![
            arg(row.id.as_ref()),
            arg(row.hostname.as_ref()),
            arg(row.port.as_ref()),
            arg(row.fingerprint.as_ref()),
            arg(row.key_type.as_ref()),
            arg(row.added_at.as_ref()),
        ],
        update_sql: KNOWN_HOST_UPDATE,
        update_args: vec![
            arg(row.fingerprint.as_ref()),
            arg(row.key_type.as_ref()),
            arg(row.added_at.as_ref()),
            arg(row.hostname.as_ref()),
            arg(row.port.as_ref()),
        ],
    }
}

fn workspace_plan(row: &super::payload::WorkspaceRow, now: i64) -> Upsert {
    let shared = || {
        vec![
            arg(row.name.as_ref()),
            arg(row.description.as_ref()),
            arg(row.icon.as_ref()),
            arg(row.color.as_ref()),
            arg(row.order.as_ref()),
            arg(row.is_active.as_ref()),
        ]
    };
    let mut insert_args = vec![arg(row.id.as_ref())];
    insert_args.extend(shared());
    insert_args.push(arg(row.created_at.as_ref()));
    insert_args.push(arg(row.updated_at.as_ref()));
    let mut update_args = shared();
    update_args.push(SqlArg::Int(now));
    update_args.push(arg(row.id.as_ref()));
    Upsert {
        credential_arg_index: None,
        exists_sql: WORKSPACE_EXISTS,
        exists_args: vec![arg(row.id.as_ref())],
        insert_sql: WORKSPACE_INSERT,
        insert_args,
        update_sql: WORKSPACE_UPDATE,
        update_args,
    }
}

/// Table order matches the previous frontend loop: parents before children.
async fn apply(
    conn: &mut SqliteConnection,
    payload: &ImportPayload,
) -> Result<ImportReport, ImportError> {
    #[cfg(test)]
    fault_injection::maybe_panic_inside_transaction();

    let replace = payload.is_replace();
    let now = payload.now_ms();
    // What the file brought along is computed once, from the rows as they arrived,
    // before a single statement runs: the same pass the validation used, so the
    // counters in the report are the ones that decision was made on.
    let mut report = ImportReport {
        secrets: payload.scan_secrets(),
        credentials_needing_rebind: rebind_list(payload),
        ..ImportReport::default()
    };

    for row in &payload.groups {
        upsert(
            conn,
            &mut report.groups,
            &mut report.preserved_credentials,
            replace,
            group_plan(row),
        )
        .await?;
    }
    for row in &payload.hosts {
        let conflict = if replace {
            host_identity_conflict(conn, row).await?
        } else {
            None
        };
        if let Some((local_target, imported_target, had_local_ref)) = &conflict {
            report.identity_conflicts.push(IdentityConflict {
                resource: "host",
                id: row_arg_string(row.id.as_ref()),
                name: row_arg_string(row.name.as_ref()),
                local_target: local_target.clone(),
                imported_target: imported_target.clone(),
            });
            if *had_local_ref {
                report.cleared_references += 1;
            }
            report_needs_rebind(
                &mut report,
                NeedsRebind {
                    resource: "host",
                    id: row_arg_string(row.id.as_ref()),
                    name: row_arg_string(row.name.as_ref()),
                    kinds: imported_kinds(row.credential_ref.as_ref(), "host"),
                },
            );
        }
        let rebound = conflict.is_none() && matches!(imported_ref_arg(row), SqlArg::Text(_));
        let applied = upsert(
            conn,
            &mut report.hosts,
            &mut report.preserved_credentials,
            replace,
            host_plan(row, now, conflict.is_some()),
        )
        .await?;
        if applied && rebound {
            report.rebound_credentials += 1;
        }
    }
    for row in &payload.snippet_packages {
        upsert(
            conn,
            &mut report.snippet_packages,
            &mut report.preserved_credentials,
            replace,
            snippet_package_plan(row),
        )
        .await?;
    }
    for row in &payload.snippets {
        upsert(
            conn,
            &mut report.snippets,
            &mut report.preserved_credentials,
            replace,
            snippet_plan(row),
        )
        .await?;
    }
    for row in &payload.ssh_keys {
        let conflict = if replace {
            ssh_key_identity_conflict(conn, row).await?
        } else {
            None
        };
        if let Some((local_target, imported_target, had_local_ref)) = &conflict {
            report.identity_conflicts.push(IdentityConflict {
                resource: "sshKey",
                id: row_arg_string(row.id.as_ref()),
                name: row_arg_string(row.name.as_ref()),
                local_target: local_target.clone(),
                imported_target: imported_target.clone(),
            });
            if *had_local_ref {
                report.cleared_references += 1;
            }
            report_needs_rebind(
                &mut report,
                NeedsRebind {
                    resource: "sshKey",
                    id: row_arg_string(row.id.as_ref()),
                    name: row_arg_string(row.name.as_ref()),
                    kinds: imported_kinds(row.credential_ref.as_ref(), "ssh-key"),
                },
            );
        }
        let rebound = conflict.is_none() && matches!(imported_key_ref_arg(row), SqlArg::Text(_));
        let applied = upsert(
            conn,
            &mut report.ssh_keys,
            &mut report.preserved_credentials,
            replace,
            ssh_key_plan(row, now, conflict.is_some()),
        )
        .await?;
        if applied && rebound {
            report.rebound_credentials += 1;
        }
    }
    for row in &payload.known_hosts {
        upsert(
            conn,
            &mut report.known_hosts,
            &mut report.preserved_credentials,
            replace,
            known_host_plan(row),
        )
        .await?;
    }
    for row in &payload.workspaces {
        upsert(
            conn,
            &mut report.workspaces,
            &mut report.preserved_credentials,
            replace,
            workspace_plan(row, now),
        )
        .await?;
    }
    for row in &payload.workspace_layouts {
        // A layout without data is skipped, exactly like the previous loop.
        let Some(layout) = layout_arg(row.layout_data.as_ref()) else {
            continue;
        };
        execute(
            conn,
            WORKSPACE_LAYOUT_UPSERT,
            &[arg(row.workspace_id.as_ref()), layout],
        )
        .await?;
    }
    for (key, value) in &payload.settings {
        let key_arg = SqlArg::Text(key.clone());
        if !replace && exists(conn, SETTING_EXISTS, std::slice::from_ref(&key_arg)).await? {
            continue;
        }
        execute(conn, SETTING_UPSERT, &[key_arg, setting_value(value)]).await?;
    }

    Ok(report)
}

/// `layout_data` is stored as JSON text; a missing or null value skips the row.
fn layout_arg(value: Option<&Value>) -> Option<SqlArg> {
    match value {
        None | Some(Value::Null) => None,
        Some(layout) => Some(SqlArg::Text(layout.to_string())),
    }
}

/// Which rows the user must rebind a credential for after this import.
///
/// Two sources, unioned because they mean the same thing to the user:
///
/// - the file described a stored credential (a source-device reference) that could
///   not be carried across, and
/// - the file carried a plaintext secret that the `discard` policy dropped.
///
/// A row under `migrate` has a bound reference and is *not* listed: its secret is
/// in this device's vault already.
fn rebind_list(payload: &ImportPayload) -> Vec<NeedsRebind> {
    let mut rebind = Vec::new();
    let discarded = payload.secrets_policy() == super::payload::SecretsPolicy::Discard;

    for row in &payload.hosts {
        let id = row_arg_string(row.id.as_ref());
        let name = row_arg_string(row.name.as_ref());
        // A bound reference means this import already put the secret in this
        // device's vault; the host is ready to connect and must not be reported as
        // needing anything. Checked first, because under `migrate` the file's own
        // reference is still present as the record of what the source device had.
        if parse_bound_ref_for(
            row.bound_credential_ref.as_ref(),
            crate::credential_ref::CredentialResourceType::Host,
        )
        .is_some()
        {
            continue;
        }
        // `NeedsRebind` is the report, not the kind list. An unknown provider or a
        // damaged reference yields an empty list — the source stored a credential
        // this build cannot name — and filtering on `is_empty` dropped exactly
        // those rows, so the import completed and said nothing.
        if let ImportedCredentialRef::NeedsRebind { kinds } =
            imported_credential_ref(row.credential_ref.as_ref())
        {
            rebind.push(NeedsRebind {
                resource: "host",
                id,
                name,
                kinds,
            });
            continue;
        }
        if !discarded {
            continue;
        }
        // The file had no reference but did have a plaintext secret; name the
        // kinds so the prompt is specific.
        let presence = host_presence(row.password.as_ref(), row.private_key.as_ref());
        if !presence.any() {
            continue;
        }
        let mut kinds = Vec::new();
        if presence.password {
            kinds.push("password".to_string());
        }
        if presence.private_key {
            kinds.push("privateKey".to_string());
        }
        rebind.push(NeedsRebind {
            resource: "host",
            id,
            name,
            kinds,
        });
    }

    for row in &payload.ssh_keys {
        if parse_bound_ref_for(
            row.bound_credential_ref.as_ref(),
            crate::credential_ref::CredentialResourceType::SshKey,
        )
        .is_some()
        {
            continue;
        }
        // A key that describes a stored credential must be reported even when the
        // file carries no plaintext: the whole point of the vault is that the
        // secret is not in the file, so `presence` is empty for exactly the rows
        // that need rebinding. Checking only the plaintext columns dropped them.
        if let ImportedCredentialRef::NeedsRebind { kinds } = imported_credential_ref_for(
            row.credential_ref.as_ref(),
            crate::credential_ref::CredentialResourceType::SshKey,
        ) {
            rebind.push(NeedsRebind {
                resource: "sshKey",
                id: row_arg_string(row.id.as_ref()),
                name: row_arg_string(row.name.as_ref()),
                kinds,
            });
            continue;
        }
        let presence = ssh_key_presence(row.private_key.as_ref(), row.passphrase.as_ref());
        if !presence.any() {
            continue;
        }
        let mut kinds = Vec::new();
        if presence.private_key {
            kinds.push("privateKey".to_string());
        }
        if presence.passphrase {
            kinds.push("passphrase".to_string());
        }
        rebind.push(NeedsRebind {
            resource: "sshKey",
            id: row_arg_string(row.id.as_ref()),
            name: row_arg_string(row.name.as_ref()),
            kinds,
        });
    }

    rebind
}

fn row_arg_string(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => text.clone(),
        _ => String::new(),
    }
}

/// Roll the transaction back, reporting whether the connection is clean again.
///
/// Every failed branch of `run_import` goes through this, including a statement
/// failure, `COMMIT` failure, the budget expiring and a panic inside the body. A
/// `BEGIN` that failed also takes this path, where `ROLLBACK` reports "no transaction
/// is active" and the connection is closed even though it was clean: after a cancelled
/// `BEGIN` nothing here can prove the transaction was never opened, and closing is the
/// only answer that cannot put a dirty connection back into the pool.
async fn rollback(conn: &mut SqliteConnection) -> bool {
    #[cfg(test)]
    if fault_injection::take_rollback_failure() {
        // Simulated broken connection: the transaction is left open on purpose,
        // which is exactly the state a failed ROLLBACK leaves behind.
        tracing::warn!("import rollback injected a failure");
        return false;
    }

    match sqlx::query(ROLLBACK).execute(&mut *conn).await {
        Ok(_) => true,
        Err(error) => {
            tracing::warn!(error = %error, "import rollback reported a failure");
            false
        }
    }
}

/// End a failed import without handing a dirty connection to the next borrower.
///
/// A `ROLLBACK` that fails can leave the transaction open. Releasing that
/// connection to the pool would put every later statement of an unrelated
/// caller inside a transaction belonging to a finished import, so the connection
/// is closed instead: closing is the only release that cannot carry the
/// transaction along, and the pool opens a fresh connection for whoever asks
/// next.
async fn finish_failed(mut conn: PoolConnection<Sqlite>, error: ImportError) -> ImportError {
    if rollback(&mut conn).await {
        return error;
    }

    if let Err(close_error) = conn.close().await {
        tracing::warn!(
            error = %close_error,
            "import could not close the connection whose rollback failed"
        );
    }
    error
}

/// Runs the whole import on one connection inside one transaction.
///
/// `budget` covers `BEGIN` through `COMMIT`; waiting for the process-wide
/// import lock is not part of it, so a queued import cannot time out before it
/// starts writing. A timeout, a statement error or a panic rolls back on the
/// same connection that opened the transaction, and a rollback that itself fails
/// closes that connection rather than returning it to the pool.
pub async fn run_import(
    pool: &Pool<Sqlite>,
    payload: &ImportPayload,
    budget: Duration,
) -> Result<ImportReport, ImportError> {
    payload.validate()?;
    let started = Instant::now();
    let _serialized = IMPORT_LOCK.lock().await;
    let mut conn = pool
        .acquire()
        .await
        .map_err(|error| ImportError::Acquire(error.to_string()))?;

    let outcome = {
        let work = async {
            let conn: &mut SqliteConnection = &mut conn;
            execute(conn, BEGIN_IMMEDIATE, &[])
                .await
                .map_err(|error| ImportError::Begin(error.to_string()))?;
            let report = apply(conn, payload).await?;
            execute(conn, COMMIT, &[])
                .await
                .map_err(|error| ImportError::Commit(error.to_string()))?;
            Ok::<ImportReport, ImportError>(report)
        };
        // A panic in the body would otherwise unwind out of this function and drop the
        // pooled connection with its transaction still open -- the pool would then hand
        // the next caller a connection inside a transaction belonging to a finished
        // import, which is exactly the state a failed ROLLBACK leaves behind. Catching
        // the unwind keeps that case on the same cleanup path as every other failure.
        let guarded = AssertUnwindSafe(work).catch_unwind();
        tokio::time::timeout(budget, guarded).await
    };

    match outcome {
        Ok(Ok(Ok(report))) => {
            tracing::info!(
                groups = report.groups,
                hosts = report.hosts,
                snippets = report.snippets,
                ssh_keys = report.ssh_keys,
                known_hosts = report.known_hosts,
                workspaces = report.workspaces,
                elapsed_ms = started.elapsed().as_millis() as u64,
                "backup import committed"
            );
            Ok(report)
        }
        Ok(Ok(Err(error))) => Err(finish_failed(conn, error).await),
        Ok(Err(payload)) => {
            let message = panic_message(payload);
            tracing::warn!(panic = %message, "import panicked inside its transaction");
            Err(finish_failed(conn, ImportError::Panicked(message)).await)
        }
        Err(_elapsed) => Err(finish_failed(conn, ImportError::Timeout(budget)).await),
    }
}

/// Test-only fault injection for the rollback seam.
///
/// The flag is thread-local and the test that arms it pins itself to a
/// current-thread runtime, so an injected failure cannot reach a test running in
/// parallel.
#[cfg(test)]
pub(super) mod fault_injection {
    use std::cell::Cell;

    thread_local! {
        static ROLLBACK_FAILS: Cell<bool> = const { Cell::new(false) };
        static APPLY_PANICS: Cell<bool> = const { Cell::new(false) };
    }

    /// Arm the next import to panic after its transaction is open.
    pub(in crate::db_import) fn fail_next_apply() {
        APPLY_PANICS.with(|flag| flag.set(true));
    }

    /// Panic once if armed. Called inside the transaction body, i.e. after `BEGIN`.
    pub(super) fn maybe_panic_inside_transaction() {
        if APPLY_PANICS.with(|flag| flag.replace(false)) {
            panic!("injected panic inside the import transaction");
        }
    }

    /// Arm the next failed import to be unable to roll back.
    pub(in crate::db_import) fn fail_next_rollback() {
        ROLLBACK_FAILS.with(|flag| flag.set(true));
    }

    /// Disarm the injection.
    pub(in crate::db_import) fn clear() {
        ROLLBACK_FAILS.with(|flag| flag.set(false));
        APPLY_PANICS.with(|flag| flag.set(false));
    }

    /// Consume an armed failure, if any.
    pub(super) fn take_rollback_failure() -> bool {
        ROLLBACK_FAILS.with(|flag| flag.replace(false))
    }
}
