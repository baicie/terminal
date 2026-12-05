//! Single-resource credential migration: journal, conditional commit, test provider.
//!
//! ## What this module owns
//!
//! - The durable journal for one resource migration. It contains ids, provider
//!   names, generations, kinds and stages — never a secret value.
//! - The domain boundary: a provider trait and an owner-row trait. OS/provider
//!   calls happen outside any SQLite transaction; only the short conditional
//!   update and journal writes touch SQLite.
//! - The resume rules for every stop point. A crash after any stage is recoverable
//!   by running the same operation id again.
//!
//! ## Stage order
//!
//! `Prepared → Writing → Verified → Committed → Cleanup → Complete`
//!
//! The old reference is only replaced after every target kind has been written and
//! read back. The conditional UPDATE compares the exact old reference and must
//! affect exactly one row; zero means another save/clear won and this attempt is a
//! conflict, not a success.

use std::collections::HashMap;
use std::sync::Arc;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use sqlx::{Pool, Sqlite};
use zeroize::Zeroizing;

use crate::credential_ref::{
    parse as parse_credential_ref, CredentialRefParse, CredentialResourceType,
};

pub type SecretValue = Zeroizing<String>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum MigrationStage {
    Prepared,
    Writing,
    Verified,
    Committed,
    Cleanup,
    Complete,
    Conflict,
}

impl MigrationStage {
    pub fn as_str(self) -> &'static str {
        match self {
            MigrationStage::Prepared => "prepared",
            MigrationStage::Writing => "writing",
            MigrationStage::Verified => "verified",
            MigrationStage::Committed => "committed",
            MigrationStage::Cleanup => "cleanup",
            MigrationStage::Complete => "complete",
            MigrationStage::Conflict => "conflict",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "prepared" => MigrationStage::Prepared,
            "writing" => MigrationStage::Writing,
            "verified" => MigrationStage::Verified,
            "committed" => MigrationStage::Committed,
            "cleanup" => MigrationStage::Cleanup,
            "complete" => MigrationStage::Complete,
            "conflict" => MigrationStage::Conflict,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CleanupStatus {
    Pending,
    Done,
    Failed,
}

impl CleanupStatus {
    fn as_str(self) -> &'static str {
        match self {
            CleanupStatus::Pending => "pending",
            CleanupStatus::Done => "done",
            CleanupStatus::Failed => "failed",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "pending" => CleanupStatus::Pending,
            "done" => CleanupStatus::Done,
            "failed" => CleanupStatus::Failed,
            _ => return None,
        })
    }
}

/// Durable, non-secret migration state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MigrationJournal {
    pub operation_id: String,
    pub local_profile_id: String,
    pub resource_type: CredentialResourceType,
    pub resource_id: String,
    /// Exact `credential_ref` string the conditional update compares against.
    pub expected_old_ref: String,
    pub target_provider: String,
    pub target_version: u64,
    pub target_ref: String,
    pub planned_parts: Vec<String>,
    pub stage: MigrationStage,
    pub cleanup_status: CleanupStatus,
}

/// What one migration needs. All values are metadata; no secret is passed in.
#[derive(Debug, Clone)]
pub struct MigrationRequest {
    pub operation_id: String,
    pub local_profile_id: String,
    pub resource_type: CredentialResourceType,
    pub resource_id: String,
    /// Vault reference currently stored on the owner row.
    pub expected_old_ref: String,
    pub target_provider: String,
    pub target_version: u64,
}

#[derive(Debug, thiserror::Error)]
pub enum MigrationError {
    #[error("the source credential reference is not usable: {0}")]
    InvalidSourceRef(String),
    #[error("the target is the same storage generation as the source")]
    NoOpTarget,
    #[error("the target credential generation is owned or reserved by another operation")]
    TargetGenerationReserved,
    #[error("another migration owns this resource")]
    JournalConflict,
    #[error("the conditional update affected {0} rows, expected exactly 1")]
    ConditionalUpdateRows(u64),
    #[error("provider failure: {0}")]
    Provider(String),
    #[error("the target provider did not return the bytes it was given for {0}")]
    VerificationMismatch(String),
    #[error("journal failure: {0}")]
    Journal(String),
    #[error("database failure: {0}")]
    Database(String),
    #[error("this owner store cannot atomically commit a reference and journal stage")]
    AtomicCommitUnsupported,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MigrationOutcome {
    Completed(MigrationJournal),
    AlreadyComplete(MigrationJournal),
    Conflict(MigrationJournal),
}

/// A secret store used by the migration. Implementations must not log values.
#[async_trait]
pub trait MigrationSecretProvider: Send + Sync {
    fn provider_id(&self) -> &str;

    /// The local data-profile binding for OS-backed providers.
    ///
    /// Vault entries are not profile-bound; an OS provider must write under the
    /// profile id the journal names. Returning `Some` makes `run_migration` refuse a
    /// provider constructed for a different profile instead of writing a credential
    /// that this installation can never find again.
    fn local_profile_id(&self) -> Option<&str> {
        None
    }

    /// Reserve one target generation for this operation.
    ///
    /// A provider that has no explicit reservation mechanism must return `false`
    /// (fail closed) until it implements one; returning `true` blindly is how two
    /// migrations write the same generation.
    async fn reserve_version(
        &self,
        _resource_type: CredentialResourceType,
        _resource_id: &str,
        _version: u64,
        _operation_id: &str,
    ) -> Result<bool, String> {
        Ok(false)
    }

    async fn read(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
    ) -> Result<Option<SecretValue>, String>;

    async fn write(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
        value: &SecretValue,
    ) -> Result<(), String>;

    async fn remove(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
    ) -> Result<(), String>;
}

/// Owner rows (hosts / ssh_keys / ai_model_profiles), kept behind one boundary.
#[async_trait]
pub trait CredentialOwnerStore: Send + Sync {
    async fn load_ref(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
    ) -> Result<Option<String>, MigrationError>;

    /// Compare-and-set one reference. `new_ref = None` is an explicit clear.
    /// Returns the rows affected; the migration requires exactly one.
    #[allow(dead_code)]
    async fn conditional_update_ref(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        expected_old_ref: Option<&str>,
        new_ref: Option<&str>,
    ) -> Result<u64, MigrationError>;

    /// Commit the owner reference and the journal's `Committed` stage atomically.
    ///
    /// Implementations must use one SQLite transaction and roll back on zero rows.
    /// The default is fail-closed so a new store cannot accidentally keep the
    /// two-commit bug.
    #[allow(clippy::too_many_arguments)]
    async fn commit_reference_with_journal(
        &self,
        _resource_type: CredentialResourceType,
        _resource_id: &str,
        _expected_old_ref: &str,
        _new_ref: &str,
        _operation_id: &str,
        _stage: MigrationStage,
        _cleanup_status: CleanupStatus,
    ) -> Result<u64, MigrationError> {
        Err(MigrationError::AtomicCommitUnsupported)
    }
}

#[async_trait]
pub trait MigrationJournalStore: Send + Sync {
    /// Insert the journal if this resource has no open migration.
    ///
    /// Returns the existing journal when `operation_id` already owns the resource,
    /// and `JournalConflict` when a different operation does.
    async fn claim(
        &self,
        journal: &MigrationJournal,
    ) -> Result<Result<MigrationJournal, MigrationError>, MigrationError>;

    /// Look up one operation without creating or modifying anything.
    ///
    /// The command layer uses this before reading the owner row. Without it, a
    /// retry of an operation that already completed reads the *new* owner
    /// reference, computes a different request, and can only be rejected as a
    /// conflict. The lookup must be side-effect free: a completed operation may
    /// not reserve another generation, touch the provider or rewrite the journal.
    async fn load_by_operation(
        &self,
        operation_id: &str,
    ) -> Result<Option<MigrationJournal>, MigrationError>;

    async fn save(&self, journal: &MigrationJournal) -> Result<(), MigrationError>;
}

pub struct MigrationProviders {
    providers: HashMap<String, Arc<dyn MigrationSecretProvider>>,
}

/// The decision a command makes before reading the owner row.
///
/// Kept as a pure function because the defect it prevents is ordering, not
/// arithmetic: a completed operation retried from the *current* owner reference
/// looks like a brand-new request to `claim` and becomes a conflict. The command
/// layer must call this first, and a unit test can then prove that a completed
/// journal short-circuits without touching the owner or a provider.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExistingOperation {
    /// No journal: read the owner, choose the next generation, create the journal.
    New,
    /// Journal exists but is complete: return it verbatim, side-effect free.
    Complete(MigrationJournal),
    /// Journal exists and records a conflict: report it, do not re-derive a request.
    Conflict(MigrationJournal),
    /// Journal exists and must be resumed from its own source/generation values.
    Resume(MigrationJournal),
}

pub fn classify_existing_operation(journal: Option<MigrationJournal>) -> ExistingOperation {
    match journal {
        None => ExistingOperation::New,
        Some(journal) => match journal.stage {
            MigrationStage::Complete => ExistingOperation::Complete(journal),
            MigrationStage::Conflict => ExistingOperation::Conflict(journal),
            _ => ExistingOperation::Resume(journal),
        },
    }
}

impl MigrationProviders {
    pub fn new(providers: Vec<Arc<dyn MigrationSecretProvider>>) -> Self {
        Self {
            providers: providers
                .into_iter()
                .map(|provider| (provider.provider_id().to_string(), provider))
                .collect(),
        }
    }

    fn get(&self, id: &str) -> Result<&Arc<dyn MigrationSecretProvider>, MigrationError> {
        self.providers
            .get(id)
            .ok_or_else(|| MigrationError::Provider(format!("provider {id} is not available")))
    }
}

fn target_ref(request: &MigrationRequest, kinds: &[String]) -> String {
    let mut value = serde_json::json!({
        "kinds": kinds,
        "provider": request.target_provider,
        "version": request.target_version,
    });
    if request.target_provider != "vault" {
        value["formatVersion"] = serde_json::json!(2);
        value["profileId"] = serde_json::json!(request.local_profile_id);
    }
    value.to_string()
}

fn source_ref(request: &MigrationRequest) -> Result<(String, u64, Vec<String>), MigrationError> {
    match parse_credential_ref(Some(&request.expected_old_ref), request.resource_type) {
        CredentialRefParse::Valid(reference) => Ok((
            reference.provider,
            reference.version.unwrap_or(0),
            reference.kinds,
        )),
        CredentialRefParse::Absent => Err(MigrationError::InvalidSourceRef(
            "the owner row has no source reference".into(),
        )),
        CredentialRefParse::Problem(
            crate::credential_ref::CredentialRefProblem::ProviderUnavailable(provider),
        ) => {
            let value: serde_json::Value = serde_json::from_str(&request.expected_old_ref)
                .map_err(|_| {
                    MigrationError::InvalidSourceRef(
                        "the system reference is not valid JSON".into(),
                    )
                })?;
            if value.get("formatVersion").and_then(|value| value.as_u64()) != Some(2) {
                return Err(MigrationError::InvalidSourceRef(
                    "the system reference is not format version 2".into(),
                ));
            }
            let version = value
                .get("version")
                .and_then(|value| value.as_u64())
                .ok_or_else(|| {
                    MigrationError::InvalidSourceRef(
                        "the system reference has no generation".into(),
                    )
                })?;
            let kinds: Vec<String> = value
                .get("kinds")
                .and_then(|value| value.as_array())
                .ok_or_else(|| {
                    MigrationError::InvalidSourceRef("the system reference has no kinds".into())
                })?
                .iter()
                .filter_map(|value| value.as_str().map(ToOwned::to_owned))
                .collect();
            if kinds.is_empty() {
                return Err(MigrationError::InvalidSourceRef(
                    "the system reference names no kinds".into(),
                ));
            }
            Ok((provider, version, kinds))
        }
        CredentialRefParse::Problem(problem) => {
            Err(MigrationError::InvalidSourceRef(problem.detail()))
        }
    }
}

fn new_journal(request: &MigrationRequest) -> Result<MigrationJournal, MigrationError> {
    let (_, _, kinds) = source_ref(request)?;
    Ok(MigrationJournal {
        operation_id: request.operation_id.clone(),
        local_profile_id: request.local_profile_id.clone(),
        resource_type: request.resource_type,
        resource_id: request.resource_id.clone(),
        expected_old_ref: request.expected_old_ref.clone(),
        target_provider: request.target_provider.clone(),
        target_version: request.target_version,
        target_ref: target_ref(request, &kinds),
        planned_parts: kinds,
        stage: MigrationStage::Prepared,
        cleanup_status: CleanupStatus::Pending,
    })
}

async fn advance(
    journal_store: &dyn MigrationJournalStore,
    journal: &mut MigrationJournal,
    stage: MigrationStage,
) -> Result<(), MigrationError> {
    journal.stage = stage;
    journal_store.save(journal).await
}

/// Run or resume one migration.
pub async fn run_migration(
    request: &MigrationRequest,
    providers: &MigrationProviders,
    owner: &dyn CredentialOwnerStore,
    journal_store: &dyn MigrationJournalStore,
) -> Result<MigrationOutcome, MigrationError> {
    /*
     * Resume by operation id before looking at what the current request proposes.
     *
     * `new_journal` and `reserve_version` both depend on `expected_old_ref`. On a retry,
     * the owner row already points at the target, so a request built from it names a
     * different source and target generation. Claiming with that request would reserve
     * the next generation and then fail `same_request`, turning a completed migration
     * into a conflict. The journal is the authority for an operation that already
     * exists; the request only describes a new one.
     */
    if let Some(existing) = journal_store
        .load_by_operation(&request.operation_id)
        .await?
    {
        let same_resource = existing.resource_type == request.resource_type
            && existing.resource_id == request.resource_id
            && existing.local_profile_id == request.local_profile_id
            && existing.target_provider == request.target_provider;
        if !same_resource {
            return Err(MigrationError::JournalConflict);
        }
        return match existing.stage {
            MigrationStage::Complete => Ok(MigrationOutcome::AlreadyComplete(existing)),
            MigrationStage::Conflict => Ok(MigrationOutcome::Conflict(existing)),
            _ => resume_migration(existing, request, providers, owner, journal_store).await,
        };
    }

    run_new_or_resume(request, providers, owner, journal_store, None).await
}

/// Continue an operation whose journal already exists.
///
/// The journal owns the source reference, target provider and target generation.
/// `request` is only checked where the caller can legitimately disagree; deriving
/// anything from the current owner would turn a resumable operation into a new one.
async fn resume_migration(
    journal: MigrationJournal,
    _request: &MigrationRequest,
    providers: &MigrationProviders,
    owner: &dyn CredentialOwnerStore,
    journal_store: &dyn MigrationJournalStore,
) -> Result<MigrationOutcome, MigrationError> {
    let resumed = MigrationRequest {
        operation_id: journal.operation_id.clone(),
        local_profile_id: journal.local_profile_id.clone(),
        resource_type: journal.resource_type,
        resource_id: journal.resource_id.clone(),
        expected_old_ref: journal.expected_old_ref.clone(),
        target_provider: journal.target_provider.clone(),
        target_version: journal.target_version,
    };
    run_new_or_resume(&resumed, providers, owner, journal_store, Some(journal)).await
}

/// Run a migration whose journal was checked above.
///
/// Kept separate so the retry branch and the new-operation branch cannot drift:
/// both execute the identical stage machine with the same ownership checks.
async fn run_new_or_resume(
    request: &MigrationRequest,
    providers: &MigrationProviders,
    owner: &dyn CredentialOwnerStore,
    journal_store: &dyn MigrationJournalStore,
    existing: Option<MigrationJournal>,
) -> Result<MigrationOutcome, MigrationError> {
    let (source_provider_id, source_version, kinds) = source_ref(request)?;
    let source = providers.get(&source_provider_id)?;
    let target = providers.get(&request.target_provider)?;
    if let Some(profile_id) = target.local_profile_id() {
        if profile_id != request.local_profile_id {
            return Err(MigrationError::Provider(
                "the target provider is bound to a different local profile".into(),
            ));
        }
    }
    if request.target_provider == source_provider_id && request.target_version == source_version {
        return Err(MigrationError::NoOpTarget);
    }
    let proposed = new_journal(request)?;
    let was_new = existing.is_none();
    let mut journal = match existing {
        Some(journal) => journal,
        None => match journal_store.claim(&proposed).await? {
            Ok(existing) => existing,
            Err(MigrationError::JournalConflict) => {
                return Ok(MigrationOutcome::Conflict(proposed));
            }
            Err(error) => return Err(error),
        },
    };

    if journal.stage == MigrationStage::Complete {
        return Ok(MigrationOutcome::AlreadyComplete(journal));
    }
    if journal.stage == MigrationStage::Conflict {
        return Ok(MigrationOutcome::Conflict(journal));
    }
    if was_new
        && !target
            .reserve_version(
                journal.resource_type,
                &journal.resource_id,
                journal.target_version,
                &journal.operation_id,
            )
            .await
            .map_err(MigrationError::Provider)?
    {
        return Err(MigrationError::TargetGenerationReserved);
    }

    let current_ref = owner
        .load_ref(request.resource_type, &request.resource_id)
        .await?;
    let owner_matches_stage = match journal.stage {
        MigrationStage::Prepared | MigrationStage::Writing | MigrationStage::Verified => {
            current_ref.as_deref() == Some(journal.expected_old_ref.as_str())
        }
        MigrationStage::Committed | MigrationStage::Cleanup => {
            current_ref.as_deref() == Some(journal.target_ref.as_str())
        }
        MigrationStage::Complete => true,
        MigrationStage::Conflict => false,
    };
    if !owner_matches_stage {
        journal.stage = MigrationStage::Conflict;
        journal_store.save(&journal).await?;
        return Ok(MigrationOutcome::Conflict(journal));
    }

    if journal.stage == MigrationStage::Prepared {
        advance(journal_store, &mut journal, MigrationStage::Writing).await?;
    }

    if journal.stage == MigrationStage::Writing {
        let mut written: Vec<String> = Vec::new();
        let mut failure: Option<MigrationError> = None;
        for kind in &kinds {
            let value = match source
                .read(
                    request.resource_type,
                    &request.resource_id,
                    source_version,
                    kind,
                )
                .await
            {
                Ok(Some(value)) => value,
                Ok(None) => {
                    failure = Some(MigrationError::Provider(format!(
                        "source provider {source_provider_id} has no {kind} for this resource"
                    )));
                    break;
                }
                Err(error) => {
                    failure = Some(MigrationError::Provider(error));
                    break;
                }
            };
            match target
                .write(
                    request.resource_type,
                    &request.resource_id,
                    request.target_version,
                    kind,
                    &value,
                )
                .await
            {
                Ok(()) => written.push(kind.clone()),
                Err(error) => {
                    failure = Some(MigrationError::Provider(error));
                    break;
                }
            }
        }

        if failure.is_none() {
            for kind in &kinds {
                let source_value = match source
                    .read(
                        request.resource_type,
                        &request.resource_id,
                        source_version,
                        kind,
                    )
                    .await
                {
                    Ok(Some(value)) => value,
                    Ok(None) => {
                        failure = Some(MigrationError::VerificationMismatch(kind.clone()));
                        break;
                    }
                    Err(error) => {
                        failure = Some(MigrationError::Provider(error));
                        break;
                    }
                };
                let target_value = match target
                    .read(
                        request.resource_type,
                        &request.resource_id,
                        request.target_version,
                        kind,
                    )
                    .await
                {
                    Ok(Some(value)) => value,
                    Ok(None) => {
                        failure = Some(MigrationError::VerificationMismatch(kind.clone()));
                        break;
                    }
                    Err(error) => {
                        failure = Some(MigrationError::Provider(error));
                        break;
                    }
                };
                if *source_value != *target_value {
                    failure = Some(MigrationError::VerificationMismatch(kind.clone()));
                    break;
                }
            }
        }

        if let Some(error) = failure {
            for written_kind in &written {
                let _ = target
                    .remove(
                        request.resource_type,
                        &request.resource_id,
                        request.target_version,
                        written_kind,
                    )
                    .await;
            }
            return Err(error);
        }
        advance(journal_store, &mut journal, MigrationStage::Verified).await?;
    }

    if journal.stage == MigrationStage::Verified {
        let updated = owner
            .commit_reference_with_journal(
                request.resource_type,
                &request.resource_id,
                &request.expected_old_ref,
                &journal.target_ref,
                &journal.operation_id,
                MigrationStage::Committed,
                journal.cleanup_status,
            )
            .await?;
        if updated == 0 {
            journal.stage = MigrationStage::Conflict;
            journal_store.save(&journal).await?;
            return Ok(MigrationOutcome::Conflict(journal));
        }
        if updated != 1 {
            return Err(MigrationError::ConditionalUpdateRows(updated));
        }
        journal.stage = MigrationStage::Committed;
    }

    if journal.stage == MigrationStage::Committed {
        advance(journal_store, &mut journal, MigrationStage::Cleanup).await?;
    }

    if journal.stage == MigrationStage::Cleanup {
        let mut cleanup_failed = false;
        for kind in &kinds {
            if source
                .remove(
                    request.resource_type,
                    &request.resource_id,
                    source_version,
                    kind,
                )
                .await
                .is_err()
            {
                cleanup_failed = true;
            }
        }
        journal.cleanup_status = if cleanup_failed {
            CleanupStatus::Failed
        } else {
            CleanupStatus::Done
        };
        journal_store.save(&journal).await?;
        if cleanup_failed {
            return Err(MigrationError::Provider(
                "the old credential generation could not be fully removed".into(),
            ));
        }
        advance(journal_store, &mut journal, MigrationStage::Complete).await?;
    }

    Ok(MigrationOutcome::Completed(journal))
}

/// SQLite implementation of the owner-row boundary.
///
/// Every method is one short statement. No transaction is opened here, so provider
/// calls (which happen between these calls) never hold a SQLite write transaction.
pub struct SqliteOwnerStore {
    pool: Pool<Sqlite>,
}

impl SqliteOwnerStore {
    pub fn new(pool: Pool<Sqlite>) -> Self {
        Self { pool }
    }
}

fn table_for(resource_type: CredentialResourceType) -> (&'static str, &'static str) {
    match resource_type {
        CredentialResourceType::Host => ("hosts", "credential_ref"),
        CredentialResourceType::SshKey => ("ssh_keys", "credential_ref"),
        CredentialResourceType::Model => ("ai_model_profiles", "secret_ref"),
    }
}

fn owner_update_sql(resource_type: CredentialResourceType) -> String {
    let (table, column) = table_for(resource_type);
    let clear_plaintext = match resource_type {
        CredentialResourceType::Host => "password = NULL, private_key = NULL, ",
        CredentialResourceType::SshKey => "private_key = NULL, passphrase = NULL, ",
        CredentialResourceType::Model => "",
    };
    format!(
        "UPDATE {table} SET {clear_plaintext}{column} = ?, \
         updated_at = CAST(strftime('%s','now') AS INTEGER) * 1000 \
         WHERE id = ? AND {column} IS ?"
    )
}

#[async_trait]
impl CredentialOwnerStore for SqliteOwnerStore {
    async fn load_ref(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
    ) -> Result<Option<String>, MigrationError> {
        let (table, column) = table_for(resource_type);
        let sql = format!("SELECT {column} FROM {table} WHERE id = ?");
        let row: Option<(Option<String>,)> = sqlx::query_as(&sql)
            .bind(resource_id)
            .fetch_optional(&self.pool)
            .await
            .map_err(|error| MigrationError::Database(error.to_string()))?;
        Ok(row.and_then(|(value,)| value))
    }

    async fn conditional_update_ref(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        expected_old_ref: Option<&str>,
        new_ref: Option<&str>,
    ) -> Result<u64, MigrationError> {
        let result = sqlx::query(&owner_update_sql(resource_type))
            .bind(new_ref)
            .bind(resource_id)
            .bind(expected_old_ref)
            .execute(&self.pool)
            .await
            .map_err(|error| MigrationError::Database(error.to_string()))?;
        Ok(result.rows_affected())
    }

    async fn commit_reference_with_journal(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        expected_old_ref: &str,
        new_ref: &str,
        operation_id: &str,
        stage: MigrationStage,
        cleanup_status: CleanupStatus,
    ) -> Result<u64, MigrationError> {
        let mut transaction = self
            .pool
            .begin()
            .await
            .map_err(|error| MigrationError::Database(error.to_string()))?;
        let result = sqlx::query(&owner_update_sql(resource_type))
            .bind(new_ref)
            .bind(resource_id)
            .bind(expected_old_ref)
            .execute(&mut *transaction)
            .await
            .map_err(|error| MigrationError::Database(error.to_string()))?;
        let rows = result.rows_affected();
        if rows != 1 {
            // Zero means another writer won; >1 is impossible with a primary key
            // but is still not a valid commit. Roll back both statements.
            transaction
                .rollback()
                .await
                .map_err(|error| MigrationError::Database(error.to_string()))?;
            return Ok(rows);
        }
        let journal = sqlx::query(
            "UPDATE credential_migration_journal SET stage = ?, cleanup_status = ?, \
             updated_at = strftime('%s','now') WHERE operation_id = ?",
        )
        .bind(stage.as_str())
        .bind(cleanup_status.as_str())
        .bind(operation_id)
        .execute(&mut *transaction)
        .await
        .map_err(|error| MigrationError::Database(error.to_string()))?;
        if journal.rows_affected() != 1 {
            transaction
                .rollback()
                .await
                .map_err(|error| MigrationError::Database(error.to_string()))?;
            return Err(MigrationError::Journal(
                "the journal row disappeared during the atomic commit".into(),
            ));
        }
        transaction
            .commit()
            .await
            .map_err(|error| MigrationError::Database(error.to_string()))?;
        Ok(rows)
    }
}

/// SQLite-backed journal. It stores metadata only; there is no secret column.
pub struct SqliteMigrationJournal {
    pool: Pool<Sqlite>,
}

impl SqliteMigrationJournal {
    pub async fn new(pool: Pool<Sqlite>) -> Result<Self, MigrationError> {
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS credential_migration_journal (\
                operation_id TEXT PRIMARY KEY,\
                local_profile_id TEXT NOT NULL,\
                resource_type TEXT NOT NULL,\
                resource_id TEXT NOT NULL,\
                expected_old_ref TEXT NOT NULL,\
                target_provider TEXT NOT NULL,\
                target_version INTEGER NOT NULL,\
                target_ref TEXT NOT NULL,\
                planned_parts TEXT NOT NULL,\
                stage TEXT NOT NULL,\
                cleanup_status TEXT NOT NULL,\
                updated_at INTEGER NOT NULL\
            )",
        )
        .execute(&pool)
        .await
        .map_err(|error| MigrationError::Database(error.to_string()))?;
        sqlx::query(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_credential_migration_open \
             ON credential_migration_journal(resource_type, resource_id) \
             WHERE stage NOT IN ('complete', 'conflict')",
        )
        .execute(&pool)
        .await
        .map_err(|error| MigrationError::Database(error.to_string()))?;
        Ok(Self { pool })
    }

    async fn load_by_resource(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
    ) -> Result<Option<MigrationJournal>, MigrationError> {
        let row: Option<JournalRow> = sqlx::query_as(
            "SELECT operation_id, local_profile_id, resource_type, resource_id, \
                    expected_old_ref, target_provider, target_version, target_ref, \
                    planned_parts, stage, cleanup_status \
             FROM credential_migration_journal \
             WHERE resource_type = ? AND resource_id = ? \
               AND stage NOT IN ('complete', 'conflict') LIMIT 1",
        )
        .bind(resource_type.as_str())
        .bind(resource_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|error| MigrationError::Database(error.to_string()))?;
        row.map(JournalRow::into_journal).transpose()
    }

    pub async fn load_by_operation(
        &self,
        operation_id: &str,
    ) -> Result<Option<MigrationJournal>, MigrationError> {
        let row: Option<JournalRow> = sqlx::query_as(
            "SELECT operation_id, local_profile_id, resource_type, resource_id, \
                    expected_old_ref, target_provider, target_version, target_ref, \
                    planned_parts, stage, cleanup_status \
             FROM credential_migration_journal WHERE operation_id = ? LIMIT 1",
        )
        .bind(operation_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|error| MigrationError::Database(error.to_string()))?;
        row.map(JournalRow::into_journal).transpose()
    }

    fn same_request(existing: &MigrationJournal, requested: &MigrationJournal) -> bool {
        existing.resource_type == requested.resource_type
            && existing.resource_id == requested.resource_id
            && existing.expected_old_ref == requested.expected_old_ref
            && existing.target_provider == requested.target_provider
            && existing.target_version == requested.target_version
    }
}

#[derive(sqlx::FromRow)]
struct JournalRow {
    operation_id: String,
    local_profile_id: String,
    resource_type: String,
    resource_id: String,
    expected_old_ref: String,
    target_provider: String,
    target_version: i64,
    target_ref: String,
    planned_parts: String,
    stage: String,
    cleanup_status: String,
}

impl JournalRow {
    fn into_journal(self) -> Result<MigrationJournal, MigrationError> {
        Ok(MigrationJournal {
            operation_id: self.operation_id,
            local_profile_id: self.local_profile_id,
            resource_type: CredentialResourceType::parse(&self.resource_type)
                .ok_or_else(|| MigrationError::Journal("unknown resource type".into()))?,
            resource_id: self.resource_id,
            expected_old_ref: self.expected_old_ref,
            target_provider: self.target_provider,
            target_version: self.target_version as u64,
            target_ref: self.target_ref,
            planned_parts: serde_json::from_str(&self.planned_parts)
                .map_err(|error| MigrationError::Journal(error.to_string()))?,
            stage: MigrationStage::parse(&self.stage)
                .ok_or_else(|| MigrationError::Journal("unknown stage".into()))?,
            cleanup_status: CleanupStatus::parse(&self.cleanup_status)
                .ok_or_else(|| MigrationError::Journal("unknown cleanup status".into()))?,
        })
    }
}

#[async_trait]
impl MigrationJournalStore for SqliteMigrationJournal {
    async fn load_by_operation(
        &self,
        operation_id: &str,
    ) -> Result<Option<MigrationJournal>, MigrationError> {
        SqliteMigrationJournal::load_by_operation(self, operation_id).await
    }

    async fn claim(
        &self,
        journal: &MigrationJournal,
    ) -> Result<Result<MigrationJournal, MigrationError>, MigrationError> {
        if let Some(existing) = self.load_by_operation(&journal.operation_id).await? {
            return if Self::same_request(&existing, journal) {
                Ok(Ok(existing))
            } else {
                Ok(Err(MigrationError::JournalConflict))
            };
        }
        let result = sqlx::query(
            "INSERT OR IGNORE INTO credential_migration_journal \
             (operation_id, local_profile_id, resource_type, resource_id, expected_old_ref, \
              target_provider, target_version, target_ref, planned_parts, stage, \
              cleanup_status, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%s','now'))",
        )
        .bind(&journal.operation_id)
        .bind(&journal.local_profile_id)
        .bind(journal.resource_type.as_str())
        .bind(&journal.resource_id)
        .bind(&journal.expected_old_ref)
        .bind(&journal.target_provider)
        .bind(journal.target_version as i64)
        .bind(&journal.target_ref)
        .bind(serde_json::to_string(&journal.planned_parts).unwrap_or_else(|_| "[]".into()))
        .bind(journal.stage.as_str())
        .bind(journal.cleanup_status.as_str())
        .execute(&self.pool)
        .await
        .map_err(|error| MigrationError::Database(error.to_string()))?;

        if result.rows_affected() == 1 {
            return Ok(Ok(journal.clone()));
        }
        if let Some(existing) = self.load_by_operation(&journal.operation_id).await? {
            return if Self::same_request(&existing, journal) {
                Ok(Ok(existing))
            } else {
                Ok(Err(MigrationError::JournalConflict))
            };
        }
        match self
            .load_by_resource(journal.resource_type, &journal.resource_id)
            .await?
        {
            Some(existing) if existing.operation_id == journal.operation_id => Ok(Ok(existing)),
            Some(_) => Ok(Err(MigrationError::JournalConflict)),
            None => Err(MigrationError::Journal(
                "the insert was ignored but no open journal exists".into(),
            )),
        }
    }

    async fn save(&self, journal: &MigrationJournal) -> Result<(), MigrationError> {
        let result = sqlx::query(
            "UPDATE credential_migration_journal SET stage = ?, cleanup_status = ?, \
             updated_at = strftime('%s','now') WHERE operation_id = ?",
        )
        .bind(journal.stage.as_str())
        .bind(journal.cleanup_status.as_str())
        .bind(&journal.operation_id)
        .execute(&self.pool)
        .await
        .map_err(|error| MigrationError::Database(error.to_string()))?;
        if result.rows_affected() != 1 {
            return Err(MigrationError::Journal(
                "the journal row disappeared".into(),
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Mutex;

    use async_trait::async_trait;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    use super::*;
    use crate::credential_ref::CredentialResourceType;

    struct MemoryProvider {
        id: &'static str,
        entries: Mutex<HashMap<String, String>>,
        reservations: Mutex<HashMap<String, String>>,
        sql_active: Arc<AtomicBool>,
        fail_write_after: AtomicUsize,
        fail_cleanup: AtomicBool,
    }

    impl MemoryProvider {
        fn new(id: &'static str, sql_active: Arc<AtomicBool>) -> Self {
            Self {
                id,
                entries: Mutex::new(HashMap::new()),
                reservations: Mutex::new(HashMap::new()),
                sql_active,
                fail_write_after: AtomicUsize::new(usize::MAX),
                fail_cleanup: AtomicBool::new(false),
            }
        }

        fn key(
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
            kind: &str,
        ) -> String {
            format!(
                "{}:{}:{}:{}",
                resource_type.as_str(),
                resource_id,
                version,
                kind
            )
        }

        fn get(&self, key: &str) -> Option<String> {
            self.entries.lock().unwrap().get(key).cloned()
        }

        fn seed(&self, key: &str, value: &str) {
            self.entries
                .lock()
                .unwrap()
                .insert(key.to_string(), value.to_string());
        }

        fn reservation_key(
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
        ) -> String {
            format!("{}:{}:{}", resource_type.as_str(), resource_id, version)
        }
    }

    #[async_trait]
    impl MigrationSecretProvider for MemoryProvider {
        fn provider_id(&self) -> &str {
            self.id
        }

        async fn reserve_version(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
            operation_id: &str,
        ) -> Result<bool, String> {
            let reservation = Self::reservation_key(resource_type, resource_id, version);
            let prefix = format!("{reservation}:");
            let mut reservations = self.reservations.lock().unwrap();
            match reservations.get(&reservation) {
                Some(owner) => Ok(owner == operation_id),
                None => {
                    let entries = self.entries.lock().unwrap();
                    if entries.keys().any(|key| key.starts_with(&prefix)) {
                        return Ok(false);
                    }
                    reservations.insert(reservation, operation_id.to_string());
                    Ok(true)
                }
            }
        }

        async fn read(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
            kind: &str,
        ) -> Result<Option<SecretValue>, String> {
            assert!(
                !self.sql_active.load(Ordering::SeqCst),
                "provider read happened while SQLite was held"
            );
            Ok(self
                .get(&Self::key(resource_type, resource_id, version, kind))
                .map(Zeroizing::new))
        }

        async fn write(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
            kind: &str,
            value: &SecretValue,
        ) -> Result<(), String> {
            assert!(
                !self.sql_active.load(Ordering::SeqCst),
                "provider write happened while SQLite was held"
            );
            let remaining = self.fail_write_after.load(Ordering::SeqCst);
            if remaining == 0 {
                return Err("injected write failure".into());
            }
            if remaining != usize::MAX {
                self.fail_write_after.fetch_sub(1, Ordering::SeqCst);
            }
            self.seed(&Self::key(resource_type, resource_id, version, kind), value);
            Ok(())
        }

        async fn remove(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            version: u64,
            kind: &str,
        ) -> Result<(), String> {
            assert!(
                !self.sql_active.load(Ordering::SeqCst),
                "provider cleanup happened while SQLite was held"
            );
            if self.fail_cleanup.load(Ordering::SeqCst) {
                return Err("injected cleanup failure".into());
            }
            self.entries.lock().unwrap().remove(&Self::key(
                resource_type,
                resource_id,
                version,
                kind,
            ));
            Ok(())
        }
    }

    struct TrackedOwner {
        inner: SqliteOwnerStore,
        sql_active: Arc<AtomicBool>,
    }

    #[async_trait]
    impl CredentialOwnerStore for TrackedOwner {
        async fn load_ref(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
        ) -> Result<Option<String>, MigrationError> {
            self.sql_active.store(true, Ordering::SeqCst);
            let result = self.inner.load_ref(resource_type, resource_id).await;
            self.sql_active.store(false, Ordering::SeqCst);
            result
        }

        async fn conditional_update_ref(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            expected_old_ref: Option<&str>,
            new_ref: Option<&str>,
        ) -> Result<u64, MigrationError> {
            self.sql_active.store(true, Ordering::SeqCst);
            let result = self
                .inner
                .conditional_update_ref(resource_type, resource_id, expected_old_ref, new_ref)
                .await;
            self.sql_active.store(false, Ordering::SeqCst);
            result
        }

        async fn commit_reference_with_journal(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            expected_old_ref: &str,
            new_ref: &str,
            operation_id: &str,
            stage: MigrationStage,
            cleanup_status: CleanupStatus,
        ) -> Result<u64, MigrationError> {
            self.sql_active.store(true, Ordering::SeqCst);
            let result = self
                .inner
                .commit_reference_with_journal(
                    resource_type,
                    resource_id,
                    expected_old_ref,
                    new_ref,
                    operation_id,
                    stage,
                    cleanup_status,
                )
                .await;
            self.sql_active.store(false, Ordering::SeqCst);
            result
        }
    }

    struct CountingOwner {
        inner: SqliteOwnerStore,
        reads: Arc<AtomicUsize>,
    }

    #[async_trait]
    impl CredentialOwnerStore for CountingOwner {
        async fn load_ref(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
        ) -> Result<Option<String>, MigrationError> {
            self.reads.fetch_add(1, Ordering::SeqCst);
            self.inner.load_ref(resource_type, resource_id).await
        }

        async fn conditional_update_ref(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            expected_old_ref: Option<&str>,
            new_ref: Option<&str>,
        ) -> Result<u64, MigrationError> {
            self.inner
                .conditional_update_ref(resource_type, resource_id, expected_old_ref, new_ref)
                .await
        }

        async fn commit_reference_with_journal(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            expected_old_ref: &str,
            new_ref: &str,
            operation_id: &str,
            stage: MigrationStage,
            cleanup_status: CleanupStatus,
        ) -> Result<u64, MigrationError> {
            self.inner
                .commit_reference_with_journal(
                    resource_type,
                    resource_id,
                    expected_old_ref,
                    new_ref,
                    operation_id,
                    stage,
                    cleanup_status,
                )
                .await
        }
    }

    struct CrashAfterStage {
        inner: SqliteMigrationJournal,
        crash_at: MigrationStage,
        crashed: AtomicBool,
    }

    struct CrashAfterAtomicCommit {
        inner: TrackedOwner,
        crashed: AtomicBool,
    }

    #[async_trait]
    impl CredentialOwnerStore for CrashAfterAtomicCommit {
        async fn load_ref(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
        ) -> Result<Option<String>, MigrationError> {
            self.inner.load_ref(resource_type, resource_id).await
        }

        async fn conditional_update_ref(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            expected_old_ref: Option<&str>,
            new_ref: Option<&str>,
        ) -> Result<u64, MigrationError> {
            self.inner
                .conditional_update_ref(resource_type, resource_id, expected_old_ref, new_ref)
                .await
        }

        async fn commit_reference_with_journal(
            &self,
            resource_type: CredentialResourceType,
            resource_id: &str,
            expected_old_ref: &str,
            new_ref: &str,
            operation_id: &str,
            stage: MigrationStage,
            cleanup_status: CleanupStatus,
        ) -> Result<u64, MigrationError> {
            let result = self
                .inner
                .commit_reference_with_journal(
                    resource_type,
                    resource_id,
                    expected_old_ref,
                    new_ref,
                    operation_id,
                    stage,
                    cleanup_status,
                )
                .await?;
            if result == 1 && !self.crashed.swap(true, Ordering::SeqCst) {
                return Err(MigrationError::Journal(
                    "injected crash after the atomic commit".into(),
                ));
            }
            Ok(result)
        }
    }

    #[async_trait]
    impl MigrationJournalStore for CrashAfterStage {
        async fn load_by_operation(
            &self,
            operation_id: &str,
        ) -> Result<Option<MigrationJournal>, MigrationError> {
            self.inner.load_by_operation(operation_id).await
        }

        async fn claim(
            &self,
            journal: &MigrationJournal,
        ) -> Result<Result<MigrationJournal, MigrationError>, MigrationError> {
            let claimed = self.inner.claim(journal).await?;
            if self.crash_at == MigrationStage::Prepared
                && !self.crashed.swap(true, Ordering::SeqCst)
            {
                return Err(MigrationError::Journal("injected crash at prepared".into()));
            }
            Ok(claimed)
        }

        async fn save(&self, journal: &MigrationJournal) -> Result<(), MigrationError> {
            self.inner.save(journal).await?;
            if journal.stage == self.crash_at && !self.crashed.swap(true, Ordering::SeqCst) {
                return Err(MigrationError::Journal(format!(
                    "injected crash at {}",
                    journal.stage.as_str()
                )));
            }
            Ok(())
        }
    }

    async fn pool() -> Pool<Sqlite> {
        let options = SqliteConnectOptions::new()
            .filename(":memory:")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .expect("pool");
        sqlx::query(
            "CREATE TABLE hosts (id TEXT PRIMARY KEY, credential_ref TEXT, password TEXT, \
             private_key TEXT, updated_at INTEGER)",
        )
        .execute(&pool)
        .await
        .expect("hosts");
        sqlx::query(
            "CREATE TABLE ssh_keys (id TEXT PRIMARY KEY, credential_ref TEXT, private_key TEXT, \
             passphrase TEXT, updated_at INTEGER)",
        )
        .execute(&pool)
        .await
        .expect("keys");
        sqlx::query(
            "CREATE TABLE ai_model_profiles (id TEXT PRIMARY KEY, secret_ref TEXT, \
             updated_at INTEGER)",
        )
        .execute(&pool)
        .await
        .expect("models");
        pool
    }

    async fn seed_host(pool: &Pool<Sqlite>, id: &str, reference: &str) {
        sqlx::query(
            "INSERT INTO hosts (id, credential_ref, password, private_key, updated_at) \
             VALUES (?, ?, 'plaintext-password', 'plaintext-key', 0)",
        )
        .bind(id)
        .bind(reference)
        .execute(pool)
        .await
        .expect("seed host");
    }

    fn vault_ref(kinds: &[&str], version: Option<u64>) -> String {
        match version {
            Some(version) => serde_json::json!({
                "kinds": kinds, "provider": "vault", "version": version
            }),
            None => serde_json::json!({"kinds": kinds, "provider": "vault"}),
        }
        .to_string()
    }

    fn request(operation: &str, old_ref: &str) -> MigrationRequest {
        MigrationRequest {
            operation_id: operation.into(),
            local_profile_id: "profile-1".into(),
            resource_type: CredentialResourceType::Host,
            resource_id: "h-1".into(),
            expected_old_ref: old_ref.into(),
            target_provider: "test-target".into(),
            target_version: 2,
        }
    }

    #[tokio::test]
    async fn completes_a_vault_to_test_provider_migration_and_retires_old_data() {
        let pool = pool().await;
        let old_ref = vault_ref(&["password", "privateKey"], None);
        seed_host(&pool, "h-1", &old_ref).await;

        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "privateKey"),
            "KEY",
        );
        let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
        let providers = MigrationProviders::new(vec![source.clone(), target.clone()]);
        let owner = TrackedOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            sql_active,
        };
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");

        let outcome = run_migration(&request("op-1", &old_ref), &providers, &owner, &journal)
            .await
            .expect("migration");
        let MigrationOutcome::Completed(journal) = outcome else {
            panic!("expected completion, got {outcome:?}");
        };
        assert_eq!(journal.stage, MigrationStage::Complete);
        assert_eq!(journal.cleanup_status, CleanupStatus::Done);
        let stored_target: serde_json::Value =
            serde_json::from_str(&journal.target_ref).expect("target ref json");
        assert_eq!(stored_target["formatVersion"], 2);
        assert_eq!(stored_target["profileId"], "profile-1");
        assert_eq!(
            owner
                .load_ref(CredentialResourceType::Host, "h-1")
                .await
                .unwrap(),
            Some(journal.target_ref.clone())
        );
        assert_eq!(
            target
                .get(&MemoryProvider::key(
                    CredentialResourceType::Host,
                    "h-1",
                    2,
                    "password"
                ))
                .as_deref(),
            Some("hunter2")
        );
        assert_eq!(
            source.get(&MemoryProvider::key(
                CredentialResourceType::Host,
                "h-1",
                0,
                "password"
            )),
            None
        );
        let (plain,): (Option<String>,) =
            sqlx::query_as("SELECT password FROM hosts WHERE id = 'h-1'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(plain, None, "the committed row must not keep plaintext");
    }

    #[tokio::test]
    async fn every_stage_is_a_retryable_crash_point() {
        for crash_at in [
            MigrationStage::Prepared,
            MigrationStage::Writing,
            MigrationStage::Verified,
            MigrationStage::Cleanup,
            MigrationStage::Complete,
        ] {
            let pool = pool().await;
            let old_ref = vault_ref(&["password"], None);
            seed_host(&pool, "h-1", &old_ref).await;
            let sql_active = Arc::new(AtomicBool::new(false));
            let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
            source.seed(
                &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
                "hunter2",
            );
            let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
            let providers = MigrationProviders::new(vec![source.clone(), target.clone()]);
            let owner = TrackedOwner {
                inner: SqliteOwnerStore::new(pool.clone()),
                sql_active,
            };
            let inner = SqliteMigrationJournal::new(pool.clone())
                .await
                .expect("journal");
            let crashing = CrashAfterStage {
                inner: SqliteMigrationJournal::new(pool.clone())
                    .await
                    .expect("journal2"),
                crash_at,
                crashed: AtomicBool::new(false),
            };
            let request = request("op-crash", &old_ref);
            let first = run_migration(&request, &providers, &owner, &crashing).await;
            assert!(first.is_err(), "{crash_at:?} should have crashed");

            // Old data is still readable at every pre-commit stop point; after
            // commit the row already points at the target, and the target is
            // readable. Either way a retry finishes the same operation.
            if matches!(
                crash_at,
                MigrationStage::Prepared | MigrationStage::Writing | MigrationStage::Verified
            ) {
                assert_eq!(
                    source.get(&MemoryProvider::key(
                        CredentialResourceType::Host,
                        "h-1",
                        0,
                        "password"
                    )),
                    Some("hunter2".to_string()),
                    "{crash_at:?}: old data must remain readable before commit"
                );
            }
            let retried = run_migration(&request, &providers, &owner, &inner)
                .await
                .expect("retry");
            match retried {
                MigrationOutcome::Completed(journal)
                | MigrationOutcome::AlreadyComplete(journal) => {
                    assert_eq!(journal.stage, MigrationStage::Complete);
                }
                other => panic!("{crash_at:?}: retry returned {other:?}"),
            }
            assert_eq!(
                target
                    .get(&MemoryProvider::key(
                        CredentialResourceType::Host,
                        "h-1",
                        2,
                        "password"
                    ))
                    .as_deref(),
                Some("hunter2")
            );
        }
    }

    #[tokio::test]
    async fn a_concurrent_save_wins_and_the_migration_reports_conflict() {
        let pool = pool().await;
        let old_ref = vault_ref(&["password"], None);
        seed_host(&pool, "h-1", &old_ref).await;
        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
        let providers = MigrationProviders::new(vec![source.clone(), target]);
        let owner = TrackedOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            sql_active,
        };
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");
        let request = request("op-save", &old_ref);
        let crashing = CrashAfterStage {
            inner: SqliteMigrationJournal::new(pool.clone())
                .await
                .expect("journal2"),
            crash_at: MigrationStage::Verified,
            crashed: AtomicBool::new(false),
        };
        assert!(run_migration(&request, &providers, &owner, &crashing)
            .await
            .is_err());

        let replacement = serde_json::json!({
            "kinds": ["password"],
            "provider": "vault",
            "version": 9,
        })
        .to_string();
        assert_eq!(
            owner
                .conditional_update_ref(
                    CredentialResourceType::Host,
                    "h-1",
                    Some(&old_ref),
                    Some(&replacement)
                )
                .await
                .unwrap(),
            1
        );
        let outcome = run_migration(&request, &providers, &owner, &journal)
            .await
            .expect("retry");
        assert!(matches!(outcome, MigrationOutcome::Conflict(_)));
        assert_eq!(
            owner
                .load_ref(CredentialResourceType::Host, "h-1")
                .await
                .unwrap(),
            Some(replacement),
            "the concurrent save must be the only committed new value"
        );
    }

    #[tokio::test]
    async fn a_concurrent_clear_wins_and_the_migration_reports_conflict() {
        let pool = pool().await;
        let old_ref = vault_ref(&["password"], None);
        seed_host(&pool, "h-1", &old_ref).await;
        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
        let providers = MigrationProviders::new(vec![source.clone(), target.clone()]);
        let owner = TrackedOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            sql_active,
        };
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");
        let request = request("op-1", &old_ref);

        // The other writer clears the row after the migration wrote+verified the
        // target but before it commits. Simulate by running to Verified through a
        // journal that crashes there, then clearing.
        let crashing = CrashAfterStage {
            inner: SqliteMigrationJournal::new(pool.clone())
                .await
                .expect("journal2"),
            crash_at: MigrationStage::Verified,
            crashed: AtomicBool::new(false),
        };
        assert!(run_migration(&request, &providers, &owner, &crashing)
            .await
            .is_err());
        assert_eq!(
            owner
                .conditional_update_ref(CredentialResourceType::Host, "h-1", Some(&old_ref), None)
                .await
                .unwrap(),
            1
        );

        let outcome = run_migration(&request, &providers, &owner, &journal)
            .await
            .expect("retry");
        let MigrationOutcome::Conflict(journal) = outcome else {
            panic!("expected conflict, got {outcome:?}");
        };
        assert_eq!(journal.stage, MigrationStage::Conflict);
        assert_eq!(
            owner
                .load_ref(CredentialResourceType::Host, "h-1")
                .await
                .unwrap(),
            None,
            "the concurrent clear must win over the migration"
        );
        assert_eq!(
            source.get(&MemoryProvider::key(
                CredentialResourceType::Host,
                "h-1",
                0,
                "password"
            )),
            Some("hunter2".to_string()),
            "a conflict must not delete the old readable credential"
        );
    }

    #[tokio::test]
    async fn two_operations_cannot_own_the_same_resource() {
        let pool = pool().await;
        let old_ref = vault_ref(&["password"], None);
        seed_host(&pool, "h-1", &old_ref).await;
        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
        let providers = MigrationProviders::new(vec![source, target]);
        let owner = TrackedOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            sql_active,
        };
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");
        let first = request("op-1", &old_ref);
        let mut second = request("op-2", &old_ref);
        second.target_version = 3;
        let outcome = run_migration(&first, &providers, &owner, &journal)
            .await
            .expect("first");
        let MigrationOutcome::Completed(first_journal) = outcome else {
            panic!("first should complete");
        };
        // A completed journal no longer blocks a new operation.
        let outcome = run_migration(&second, &providers, &owner, &journal)
            .await
            .expect("second");
        assert!(matches!(outcome, MigrationOutcome::Conflict(_)));
        assert_eq!(
            owner
                .load_ref(CredentialResourceType::Host, "h-1")
                .await
                .unwrap(),
            Some(first_journal.target_ref)
        );
    }

    #[tokio::test]
    async fn a_no_op_target_is_rejected_before_a_journal_is_created() {
        let pool = pool().await;
        let old_ref = vault_ref(&["password"], None);
        seed_host(&pool, "h-1", &old_ref).await;
        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        let providers = MigrationProviders::new(vec![source]);
        let owner = TrackedOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            sql_active,
        };
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");
        let mut request = request("op-noop", &old_ref);
        request.target_provider = "vault".into();
        request.target_version = 0;

        let error = run_migration(&request, &providers, &owner, &journal)
            .await
            .expect_err("a no-op target must be refused");
        assert!(matches!(error, MigrationError::NoOpTarget));
        let (count,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM credential_migration_journal")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 0, "the rejection must happen before the claim");
    }

    #[tokio::test]
    async fn a_target_generation_reserved_by_another_operation_is_refused() {
        let pool = pool().await;
        let old_ref = vault_ref(&["password"], None);
        seed_host(&pool, "h-1", &old_ref).await;
        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
        let providers = MigrationProviders::new(vec![source, target]);
        let owner = TrackedOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            sql_active,
        };
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");
        let first = request("op-1", &old_ref);
        let outcome = run_migration(&first, &providers, &owner, &journal)
            .await
            .expect("first");
        assert!(matches!(outcome, MigrationOutcome::Completed(_)));

        let second = request("op-2", &old_ref);
        let error = run_migration(&second, &providers, &owner, &journal)
            .await
            .expect_err("the target generation is reserved");
        assert!(matches!(error, MigrationError::TargetGenerationReserved));
    }

    #[tokio::test]
    async fn a_completed_operation_retried_with_the_new_owner_is_already_complete() {
        /*
         * This is the command-layer defect in miniature.
         *
         * The command used to read the owner first. After a successful migration the
         * owner points at version 2, so a retry built `expected_old_ref=target ref`
         * and `target_version=3`, causing a new reservation and a journal mismatch.
         * The fixed `run_migration` resumes from the journal; this test supplies the
         * wrong-looking request a retry would produce and requires an idempotent
         * result with no further provider work.
         */
        let pool = pool().await;
        let old_ref = vault_ref(&["password"], None);
        seed_host(&pool, "h-1", &old_ref).await;
        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
        let providers = MigrationProviders::new(vec![source, target.clone()]);
        let owner = TrackedOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            sql_active,
        };
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");
        let first = request("op-idempotent", &old_ref);
        let outcome = run_migration(&first, &providers, &owner, &journal)
            .await
            .expect("first");
        let MigrationOutcome::Completed(completed) = outcome else {
            panic!("first migration should complete");
        };
        let target_after_first = owner
            .load_ref(CredentialResourceType::Host, "h-1")
            .await
            .unwrap()
            .expect("owner must point at the target");
        assert_eq!(target_after_first, completed.target_ref);

        let retry = request("op-idempotent", &target_after_first);
        let mut retry = retry;
        retry.target_version = 3;
        let reads = Arc::new(AtomicUsize::new(0));
        let counting_owner = CountingOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            reads: reads.clone(),
        };
        let outcome = run_migration(&retry, &providers, &counting_owner, &journal)
            .await
            .expect("retry");
        let MigrationOutcome::AlreadyComplete(retried) = outcome else {
            panic!("a retry of the same operation must be AlreadyComplete, got {outcome:?}");
        };
        assert_eq!(retried.target_version, 2);
        assert_eq!(retried.target_ref, completed.target_ref);
        assert_eq!(
            target.get(&MemoryProvider::key(
                CredentialResourceType::Host,
                "h-1",
                3,
                "password"
            )),
            None,
            "an idempotent retry must not write or reserve a new generation"
        );
        assert_eq!(
            reads.load(Ordering::SeqCst),
            0,
            "an AlreadyComplete retry must not read the owner row"
        );
    }

    #[tokio::test]
    async fn a_retry_never_writes_the_old_generation_again() {
        /*
         * The command layer used to read the owner before the journal. After a commit
         * the owner points at target version 2, so its computed retry request would
         * use version 3. Even a request that looks new must not cause provider writes
         * or reservations when the operation id is already complete.
         */
        let pool = pool().await;
        let old_ref = vault_ref(&["password"], None);
        seed_host(&pool, "h-1", &old_ref).await;
        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
        let providers = MigrationProviders::new(vec![source.clone(), target.clone()]);
        let first_owner = CountingOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            reads: Arc::new(AtomicUsize::new(0)),
        };
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");
        let owner = first_owner;
        let first = request("op-no-replay", &old_ref);
        assert!(matches!(
            run_migration(&first, &providers, &owner, &journal)
                .await
                .expect("first"),
            MigrationOutcome::Completed(_)
        ));
        let target_ref = owner
            .load_ref(CredentialResourceType::Host, "h-1")
            .await
            .unwrap()
            .unwrap();
        let retry_owner = CountingOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            reads: Arc::new(AtomicUsize::new(0)),
        };
        let mut retry = request("op-no-replay", &target_ref);
        retry.target_version = 4;
        let outcome = run_migration(&retry, &providers, &retry_owner, &journal)
            .await
            .expect("retry");
        assert!(matches!(outcome, MigrationOutcome::AlreadyComplete(_)));
        assert_eq!(
            target.get(&MemoryProvider::key(
                CredentialResourceType::Host,
                "h-1",
                4,
                "password"
            )),
            None
        );
        assert_eq!(
            target
                .get(&MemoryProvider::key(
                    CredentialResourceType::Host,
                    "h-1",
                    2,
                    "password"
                ))
                .as_deref(),
            Some("hunter2")
        );
        assert_eq!(
            source.get(&MemoryProvider::key(
                CredentialResourceType::Host,
                "h-1",
                0,
                "password"
            )),
            None,
            "the first migration cleaned the old generation; a retry must not re-create it"
        );
        assert_eq!(
            retry_owner.reads.load(Ordering::SeqCst),
            0,
            "a complete retry must not read the owner row"
        );
    }

    #[tokio::test]
    async fn a_resumed_operation_uses_the_journal_generation_not_a_new_one() {
        let pool = pool().await;
        let old_ref = vault_ref(&["password"], None);
        seed_host(&pool, "h-1", &old_ref).await;
        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
        let providers = MigrationProviders::new(vec![source, target.clone()]);
        let owner = TrackedOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            sql_active,
        };
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");
        let crashing = CrashAfterStage {
            inner: SqliteMigrationJournal::new(pool.clone())
                .await
                .expect("journal2"),
            crash_at: MigrationStage::Writing,
            crashed: AtomicBool::new(false),
        };
        let first = request("op-resume", &old_ref);
        assert!(run_migration(&first, &providers, &owner, &crashing)
            .await
            .is_err());

        let mut wrong = request("op-resume", &old_ref);
        wrong.target_version = 9;
        let outcome = run_migration(&wrong, &providers, &owner, &journal)
            .await
            .expect("resume");
        let MigrationOutcome::Completed(journal) = outcome else {
            panic!("resume should complete the operation");
        };
        assert_eq!(journal.target_version, 2, "journal generation wins");
        assert_eq!(
            target.get(&MemoryProvider::key(
                CredentialResourceType::Host,
                "h-1",
                9,
                "password"
            )),
            None,
            "a resume must not write the caller's proposed generation"
        );
    }

    #[tokio::test]
    async fn a_mid_write_failure_cleans_partial_target_kinds_and_retry_succeeds() {
        let pool = pool().await;
        let old_ref = vault_ref(&["password", "privateKey"], None);
        seed_host(&pool, "h-1", &old_ref).await;
        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "privateKey"),
            "KEY",
        );
        let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
        target.fail_write_after.store(1, Ordering::SeqCst);
        let providers = MigrationProviders::new(vec![source.clone(), target.clone()]);
        let owner = TrackedOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            sql_active,
        };
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");
        let request = request("op-partial", &old_ref);

        let error = run_migration(&request, &providers, &owner, &journal)
            .await
            .expect_err("the second kind write fails");
        assert!(matches!(error, MigrationError::Provider(_)));
        assert_eq!(
            target.get(&MemoryProvider::key(
                CredentialResourceType::Host,
                "h-1",
                2,
                "password"
            )),
            None,
            "the first written kind must be cleaned when a later kind fails"
        );
        assert_eq!(
            journal
                .load_by_resource(CredentialResourceType::Host, "h-1")
                .await
                .unwrap()
                .unwrap()
                .stage,
            MigrationStage::Writing
        );
        assert_eq!(
            source.get(&MemoryProvider::key(
                CredentialResourceType::Host,
                "h-1",
                0,
                "password"
            )),
            Some("hunter2".to_string())
        );

        target.fail_write_after.store(usize::MAX, Ordering::SeqCst);
        let outcome = run_migration(&request, &providers, &owner, &journal)
            .await
            .expect("retry");
        assert!(matches!(outcome, MigrationOutcome::Completed(_)));
        assert_eq!(
            target
                .get(&MemoryProvider::key(
                    CredentialResourceType::Host,
                    "h-1",
                    2,
                    "password"
                ))
                .as_deref(),
            Some("hunter2")
        );
        assert_eq!(
            target
                .get(&MemoryProvider::key(
                    CredentialResourceType::Host,
                    "h-1",
                    2,
                    "privateKey"
                ))
                .as_deref(),
            Some("KEY")
        );
    }

    #[tokio::test]
    async fn a_crash_after_the_atomic_commit_resumes_cleanup() {
        let pool = pool().await;
        let old_ref = vault_ref(&["password"], None);
        seed_host(&pool, "h-1", &old_ref).await;
        let sql_active = Arc::new(AtomicBool::new(false));
        let source = Arc::new(MemoryProvider::new("vault", sql_active.clone()));
        source.seed(
            &MemoryProvider::key(CredentialResourceType::Host, "h-1", 0, "password"),
            "hunter2",
        );
        let target = Arc::new(MemoryProvider::new("test-target", sql_active.clone()));
        let providers = MigrationProviders::new(vec![source.clone(), target.clone()]);
        let journal = SqliteMigrationJournal::new(pool.clone())
            .await
            .expect("journal");
        let request = request("op-commit-crash", &old_ref);
        let crashing_owner = CrashAfterAtomicCommit {
            inner: TrackedOwner {
                inner: SqliteOwnerStore::new(pool.clone()),
                sql_active: sql_active.clone(),
            },
            crashed: AtomicBool::new(false),
        };
        assert!(
            run_migration(&request, &providers, &crashing_owner, &journal)
                .await
                .is_err()
        );

        let owner = TrackedOwner {
            inner: SqliteOwnerStore::new(pool.clone()),
            sql_active,
        };
        // The atomic transaction left the owner and journal at Committed; cleanup
        // is the only remaining step.
        let outcome = run_migration(&request, &providers, &owner, &journal)
            .await
            .expect("retry");
        assert!(matches!(outcome, MigrationOutcome::Completed(_)));
        assert_eq!(
            source.get(&MemoryProvider::key(
                CredentialResourceType::Host,
                "h-1",
                0,
                "password"
            )),
            None
        );
        assert_eq!(
            target
                .get(&MemoryProvider::key(
                    CredentialResourceType::Host,
                    "h-1",
                    2,
                    "password"
                ))
                .as_deref(),
            Some("hunter2")
        );
    }

    #[tokio::test]
    async fn the_owner_store_maps_each_resource_and_requires_the_exact_old_ref() {
        let pool = pool().await;
        let old_host = vault_ref(&["password"], None);
        seed_host(&pool, "h-1", &old_host).await;
        sqlx::query(
            "INSERT INTO ssh_keys (id, credential_ref, private_key, passphrase, updated_at) \
             VALUES ('k-1', ?, 'KEY', 'PASS', 0)",
        )
        .bind(vault_ref(&["privateKey", "passphrase"], Some(1)))
        .execute(&pool)
        .await
        .expect("seed key");
        sqlx::query(
            "INSERT INTO ai_model_profiles (id, secret_ref, updated_at) \
             VALUES ('m-1', ?, 0)",
        )
        .bind(vault_ref(&["password"], Some(1)))
        .execute(&pool)
        .await
        .expect("seed model");
        let store = SqliteOwnerStore::new(pool.clone());

        let new_ref = serde_json::json!({
            "formatVersion": 2,
            "kinds": ["privateKey", "passphrase"],
            "provider": "test-target",
            "version": 2,
        })
        .to_string();
        assert_eq!(
            store
                .conditional_update_ref(
                    CredentialResourceType::SshKey,
                    "k-1",
                    Some(&vault_ref(&["privateKey", "passphrase"], Some(1))),
                    Some(&new_ref)
                )
                .await
                .unwrap(),
            1
        );
        assert_eq!(
            store
                .conditional_update_ref(
                    CredentialResourceType::Model,
                    "m-1",
                    Some(&vault_ref(&["password"], Some(1))),
                    Some(&new_ref)
                )
                .await
                .unwrap(),
            1
        );
        // A stale expected value affects zero rows, which the migration treats as a
        // conflict rather than a success.
        assert_eq!(
            store
                .conditional_update_ref(
                    CredentialResourceType::Host,
                    "h-1",
                    Some("stale"),
                    Some(&new_ref)
                )
                .await
                .unwrap(),
            0
        );
        let key_plain: (Option<String>, Option<String>) =
            sqlx::query_as("SELECT private_key, passphrase FROM ssh_keys WHERE id = 'k-1'")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(key_plain, (None, None));
    }

    #[test]
    fn journal_metadata_has_no_secret_fields() {
        let journal = new_journal(&request(
            "op-1",
            &vault_ref(&["password", "privateKey"], Some(1)),
        ))
        .expect("journal");
        let serialised = serde_json::to_string(&journal).expect("json");
        for forbidden in ["hunter2", "BEGIN OPENSSH", "super-secret-value"] {
            assert!(
                !serialised.contains(forbidden),
                "journal contains {forbidden}"
            );
        }
        assert!(serialised.contains("\"planned_parts\""));
    }
}
