//! Domain commands for explicit credential migration.
//!
//! The renderer names a resource and a target provider. The source secret is read
//! from the vault inside Rust, written to the platform provider, verified, and only
//! then does the conditional owner update switch the reference. No secret crosses
//! the IPC boundary in either direction.

use std::sync::Arc;

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime};

use crate::credential_migration::{
    classify_existing_operation, run_migration, CredentialOwnerStore, ExistingOperation,
    MigrationJournal, MigrationOutcome, MigrationProviders, MigrationRequest,
    MigrationSecretProvider, SecretValue, SqliteMigrationJournal, SqliteOwnerStore,
};
use crate::credential_ref::{parse, CredentialRefParse, CredentialResourceType};
use crate::credential_session::parse_system_ref;
use crate::db_import::application_pool;
use crate::errors::VaultError;
use crate::vault::{vault_delete, vault_get, vault_set};

const VAULT_PROVIDER: &str = "vault";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrateResourceRequest {
    pub operation_id: String,
    pub resource_type: String,
    pub resource_id: String,
    pub target_provider: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum CredentialMigrationOutcome {
    Completed,
    AlreadyComplete,
    Conflict,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrateResourceResult {
    pub operation_id: String,
    pub outcome: CredentialMigrationOutcome,
    pub stage: String,
    pub target_provider: String,
    pub target_version: u64,
    pub retryable: bool,
}

/// Decide whether an existing journal describes the resource this request names.
///
/// The caller may retry a completed operation with the same immutable identity but
/// an owner row that has already moved to the target. Only the fields that cannot
/// legitimately change are compared; the source reference and generation belong to
/// the journal, not to the retry request.
fn journal_matches_request(
    journal: &MigrationJournal,
    resource_type: CredentialResourceType,
    resource_id: &str,
    target_provider: &str,
) -> bool {
    journal.resource_type == resource_type
        && journal.resource_id == resource_id
        && journal.target_provider == target_provider
}

fn outcome_from_journal(journal: MigrationJournal, operation_id: &str) -> MigrateResourceResult {
    let (outcome, retryable) = match journal.stage {
        crate::credential_migration::MigrationStage::Complete => {
            (CredentialMigrationOutcome::AlreadyComplete, false)
        }
        _ => (CredentialMigrationOutcome::Conflict, true),
    };
    MigrateResourceResult {
        operation_id: operation_id.to_string(),
        outcome,
        stage: journal.stage.as_str().to_string(),
        target_provider: journal.target_provider,
        target_version: journal.target_version,
        retryable,
    }
}

/// Vault-backed migration source/target.
struct VaultMigrationProvider;

fn vault_key(
    resource_type: CredentialResourceType,
    resource_id: &str,
    version: u64,
    kind: &str,
) -> String {
    let namespace = resource_type.as_str();
    if version == 0 {
        format!("{namespace}:{resource_id}:{kind}")
    } else {
        format!("{namespace}:{resource_id}:{version}:{kind}")
    }
}

#[async_trait]
impl MigrationSecretProvider for VaultMigrationProvider {
    fn provider_id(&self) -> &str {
        VAULT_PROVIDER
    }

    async fn reserve_version(
        &self,
        _resource_type: CredentialResourceType,
        _resource_id: &str,
        _version: u64,
        _operation_id: &str,
    ) -> Result<bool, String> {
        // Vault keys are version-scoped; an overwrite is prevented by the migration
        // journal and by choosing version+1.
        Ok(true)
    }

    async fn read(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
    ) -> Result<Option<SecretValue>, String> {
        let key = vault_key(resource_type, resource_id, version, kind);
        let read = tokio::task::spawn_blocking(move || vault_get(key))
            .await
            .map_err(|error| format!("the vault read task failed: {error}"))?;
        match read {
            Ok(value) => Ok(Some(zeroize::Zeroizing::new(value))),
            Err(VaultError::KeyNotFound(_)) => Ok(None),
            Err(error) => Err(format!("the vault read failed: {error}")),
        }
    }

    async fn write(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
        value: &SecretValue,
    ) -> Result<(), String> {
        let key = vault_key(resource_type, resource_id, version, kind);
        let value = value.to_string();
        tokio::task::spawn_blocking(move || vault_set(key, value))
            .await
            .map_err(|error| format!("the vault write task failed: {error}"))?
            .map_err(|error| format!("the vault write failed: {error}"))
    }

    async fn remove(
        &self,
        resource_type: CredentialResourceType,
        resource_id: &str,
        version: u64,
        kind: &str,
    ) -> Result<(), String> {
        let key = vault_key(resource_type, resource_id, version, kind);
        let removed = tokio::task::spawn_blocking(move || vault_delete(key))
            .await
            .map_err(|error| format!("the vault cleanup task failed: {error}"))?;
        match removed {
            Ok(()) | Err(VaultError::KeyNotFound(_)) => Ok(()),
            Err(error) => Err(format!("the vault cleanup failed: {error}")),
        }
    }
}

#[allow(clippy::needless_return)]
pub(crate) fn platform_provider(
    provider_id: &str,
    local_profile_id: &str,
) -> Result<Arc<dyn MigrationSecretProvider>, String> {
    #[cfg(target_os = "macos")]
    {
        if provider_id != "system-keychain" {
            return Err(format!("provider {provider_id} is not available on macOS"));
        }
        return Ok(Arc::new(
            crate::credential_keychain::MacOsKeychainProvider::new(
                crate::credential_keychain::SYSTEM_KEYCHAIN_SERVICE,
                local_profile_id,
            )?,
        ));
    }
    #[cfg(windows)]
    {
        if provider_id != "windows-credential-manager" {
            return Err(format!(
                "provider {provider_id} is not available on Windows"
            ));
        }
        return Ok(Arc::new(crate::credential_windows::platform_provider(
            local_profile_id,
        )?));
    }
    #[cfg(target_os = "linux")]
    {
        if provider_id != "secret-service" {
            return Err(format!("provider {provider_id} is not available on Linux"));
        }
        return Ok(Arc::new(
            crate::credential_secret_service::SecretServiceProvider::new(
                crate::credential_secret_service::SECRET_SERVICE_NAMESPACE,
                local_profile_id,
                crate::credential_secret_service::NativeSecretServiceStore,
            )?,
        ));
    }
    #[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
    {
        let _ = local_profile_id;
        Err(format!(
            "provider {provider_id} is not implemented in this build"
        ))
    }
}

struct SourceRef {
    provider: String,
    version: u64,
    profile_id: Option<String>,
}

fn parse_source_ref(raw: &str, resource_type: CredentialResourceType) -> Result<SourceRef, String> {
    match parse(Some(raw), resource_type) {
        CredentialRefParse::Valid(reference) => Ok(SourceRef {
            provider: reference.provider,
            version: reference.version.unwrap_or(0),
            profile_id: None,
        }),
        CredentialRefParse::Absent => Err("the resource has no stored credential reference".into()),
        CredentialRefParse::Problem(
            crate::credential_ref::CredentialRefProblem::ProviderUnavailable(provider),
        ) => {
            let system = parse_system_ref(raw)?;
            if system.provider != provider {
                return Err("the stored provider changed while reading".into());
            }
            Ok(SourceRef {
                provider: system.provider,
                version: system.version,
                profile_id: system.profile_id,
            })
        }
        CredentialRefParse::Problem(problem) => Err(format!(
            "the source reference is unusable: {}",
            problem.detail()
        )),
    }
}

#[tauri::command]
pub async fn credential_migrate_resource<R: Runtime>(
    app: AppHandle<R>,
    request: MigrateResourceRequest,
) -> Result<MigrateResourceResult, String> {
    if request.operation_id.trim().is_empty() || request.resource_id.trim().is_empty() {
        return Err("the migration needs an operation id and a resource id".into());
    }
    let resource_type = CredentialResourceType::parse(&request.resource_type)
        .ok_or_else(|| "unknown credential resource type".to_string())?;
    let pool = application_pool(&app).await?;
    let journal = SqliteMigrationJournal::new(pool.clone())
        .await
        .map_err(|error| error.to_string())?;
    /*
     * The journal must be consulted before the owner row.
     *
     * A completed operation leaves the owner pointing at the target. A retry that
     * reconstructed the request from that row would name a different expected source
     * and a new target generation, so `reserve_version`/`claim` would see a different
     * request and turn an idempotent retry into a conflict. Query the completed row
     * first and return it untouched: no owner read, no reservation, no provider I/O.
     */
    let existing = classify_existing_operation(
        journal
            .load_by_operation(&request.operation_id)
            .await
            .map_err(|error| error.to_string())?,
    );
    let local_profile_id = crate::credential_keychain::local_profile_id(&app)?;
    match existing {
        ExistingOperation::New => {}
        ExistingOperation::Complete(existing) | ExistingOperation::Conflict(existing) => {
            if existing.local_profile_id != local_profile_id {
                return Err("the migration journal belongs to a different device profile".into());
            }
            if !journal_matches_request(
                &existing,
                resource_type,
                &request.resource_id,
                &request.target_provider,
            ) {
                return Err(
                    "this operation id already belongs to a different migration request".into(),
                );
            }
            return Ok(outcome_from_journal(existing, &request.operation_id));
        }
        ExistingOperation::Resume(existing) => {
            if existing.local_profile_id != local_profile_id {
                return Err("the migration journal belongs to a different device profile".into());
            }
            let source = parse_source_ref(&existing.expected_old_ref, resource_type)?;
            let mut provider_list =
                vec![Arc::new(VaultMigrationProvider) as Arc<dyn MigrationSecretProvider>];
            if source.provider != VAULT_PROVIDER {
                provider_list.push(platform_provider(&source.provider, &local_profile_id)?);
            }
            if existing.target_provider != VAULT_PROVIDER {
                let target = platform_provider(&existing.target_provider, &local_profile_id)?;
                if target.provider_id() != existing.target_provider {
                    return Err("the target provider did not match the journal".into());
                }
                if !provider_list
                    .iter()
                    .any(|provider| provider.provider_id() == target.provider_id())
                {
                    provider_list.push(target);
                }
            }
            let providers = MigrationProviders::new(provider_list);
            let owner = SqliteOwnerStore::new(pool);
            let resumed = MigrationRequest {
                operation_id: existing.operation_id.clone(),
                local_profile_id: existing.local_profile_id.clone(),
                resource_type: existing.resource_type,
                resource_id: existing.resource_id.clone(),
                expected_old_ref: existing.expected_old_ref.clone(),
                target_provider: existing.target_provider.clone(),
                target_version: existing.target_version,
            };
            let outcome = run_migration(&resumed, &providers, &owner, &journal)
                .await
                .map_err(|error| error.to_string())?;
            let (outcome, stage, retryable) = match outcome {
                MigrationOutcome::Completed(journal) => {
                    (CredentialMigrationOutcome::Completed, journal.stage, false)
                }
                MigrationOutcome::AlreadyComplete(journal) => (
                    CredentialMigrationOutcome::AlreadyComplete,
                    journal.stage,
                    false,
                ),
                MigrationOutcome::Conflict(journal) => {
                    (CredentialMigrationOutcome::Conflict, journal.stage, true)
                }
            };
            return Ok(MigrateResourceResult {
                operation_id: request.operation_id,
                outcome,
                stage: stage.as_str().to_string(),
                target_provider: request.target_provider,
                target_version: existing.target_version,
                retryable,
            });
        }
    }
    let owner = SqliteOwnerStore::new(pool.clone());
    let expected_old_ref = owner
        .load_ref(resource_type, &request.resource_id)
        .await
        .map_err(|error| error.to_string())?
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| "the resource has no stored credential reference".to_string())?;
    let source = parse_source_ref(&expected_old_ref, resource_type)?;
    let target_version = source
        .version
        .checked_add(1)
        .ok_or_else(|| "the credential generation cannot be advanced".to_string())?;
    if let Some(bound) = source.profile_id.as_deref() {
        if bound != local_profile_id {
            return Err("the source credential is bound to a different device profile".into());
        }
    }

    let mut provider_list =
        vec![Arc::new(VaultMigrationProvider) as Arc<dyn MigrationSecretProvider>];
    if source.provider != VAULT_PROVIDER {
        provider_list.push(platform_provider(&source.provider, &local_profile_id)?);
    }
    if request.target_provider != VAULT_PROVIDER {
        let target = platform_provider(&request.target_provider, &local_profile_id)?;
        if target.provider_id() != request.target_provider {
            return Err("the target provider did not match the requested provider".into());
        }
        if !provider_list
            .iter()
            .any(|provider| provider.provider_id() == target.provider_id())
        {
            provider_list.push(target);
        }
    }
    let providers = MigrationProviders::new(provider_list);
    let migration = MigrationRequest {
        operation_id: request.operation_id.clone(),
        local_profile_id,
        resource_type,
        resource_id: request.resource_id.clone(),
        expected_old_ref,
        target_provider: request.target_provider.clone(),
        target_version,
    };
    let outcome = run_migration(&migration, &providers, &owner, &journal)
        .await
        .map_err(|error| error.to_string())?;
    let (outcome, stage, retryable) = match outcome {
        MigrationOutcome::Completed(journal) => {
            (CredentialMigrationOutcome::Completed, journal.stage, false)
        }
        MigrationOutcome::AlreadyComplete(journal) => (
            CredentialMigrationOutcome::AlreadyComplete,
            journal.stage,
            false,
        ),
        MigrationOutcome::Conflict(journal) => {
            (CredentialMigrationOutcome::Conflict, journal.stage, true)
        }
    };
    Ok(MigrateResourceResult {
        operation_id: request.operation_id,
        outcome,
        stage: stage.as_str().to_string(),
        target_provider: request.target_provider,
        target_version,
        retryable,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_keys_match_the_frontend_layout_including_legacy_version_zero() {
        assert_eq!(
            vault_key(CredentialResourceType::Host, "h-1", 0, "password"),
            "host:h-1:password"
        );
        assert_eq!(
            vault_key(CredentialResourceType::SshKey, "k-1", 3, "privateKey"),
            "ssh-key:k-1:3:privateKey"
        );
        assert_eq!(
            vault_key(CredentialResourceType::Model, "p-1", 2, "password"),
            "model:p-1:2:password"
        );
    }

    #[test]
    fn a_format_two_system_ref_is_accepted_as_a_reverse_migration_source() {
        let source = parse_source_ref(
            r#"{"formatVersion":2,"provider":"system-keychain","profileId":"00000000-0000-0000-0000-000000000001","version":3,"kinds":["password"]}"#,
            CredentialResourceType::Host,
        )
        .unwrap();
        assert_eq!(source.provider, "system-keychain");
        assert_eq!(source.version, 3);
        assert_eq!(
            source.profile_id.as_deref(),
            Some("00000000-0000-0000-0000-000000000001")
        );
    }

    #[test]
    fn every_migration_outcome_keeps_its_business_meaning_across_ipc() {
        for (outcome, expected, retryable, stage) in [
            (
                CredentialMigrationOutcome::Completed,
                "completed",
                false,
                "complete",
            ),
            (
                CredentialMigrationOutcome::AlreadyComplete,
                "already-complete",
                false,
                "complete",
            ),
            (
                CredentialMigrationOutcome::Conflict,
                "conflict",
                true,
                "conflict",
            ),
        ] {
            let result = MigrateResourceResult {
                operation_id: "op-1".into(),
                outcome,
                stage: stage.into(),
                target_provider: "system-keychain".into(),
                target_version: 2,
                retryable,
            };
            let json = serde_json::to_value(&result).expect("serialize migration result");
            assert_eq!(json["outcome"], expected);
            assert_eq!(json["retryable"], retryable);
            assert_eq!(json["stage"], stage);
        }
    }

    fn journal_at(stage: crate::credential_migration::MigrationStage) -> MigrationJournal {
        MigrationJournal {
            operation_id: "op-1".into(),
            local_profile_id: "profile-1".into(),
            resource_type: CredentialResourceType::Host,
            resource_id: "h-1".into(),
            expected_old_ref: "old".into(),
            target_provider: "system-keychain".into(),
            target_version: 2,
            target_ref: "target".into(),
            planned_parts: vec!["password".into()],
            stage,
            cleanup_status: crate::credential_migration::CleanupStatus::Done,
        }
    }

    #[test]
    fn an_existing_complete_or_conflict_operation_is_decided_before_the_owner_read() {
        use crate::credential_migration::MigrationStage;

        assert_eq!(classify_existing_operation(None), ExistingOperation::New);
        let complete = classify_existing_operation(Some(journal_at(MigrationStage::Complete)));
        assert!(matches!(complete, ExistingOperation::Complete(_)));
        let conflict = classify_existing_operation(Some(journal_at(MigrationStage::Conflict)));
        assert!(matches!(conflict, ExistingOperation::Conflict(_)));
        let writing = classify_existing_operation(Some(journal_at(MigrationStage::Writing)));
        assert!(matches!(writing, ExistingOperation::Resume(_)));
    }

    #[test]
    fn a_complete_journal_maps_to_already_complete_without_retry() {
        let result = outcome_from_journal(
            journal_at(crate::credential_migration::MigrationStage::Complete),
            "op-1",
        );
        assert_eq!(result.outcome, CredentialMigrationOutcome::AlreadyComplete);
        assert!(!result.retryable);
        assert_eq!(result.target_version, 2);
    }

    #[test]
    fn a_retry_with_a_different_resource_is_rejected_not_merged() {
        let journal = journal_at(crate::credential_migration::MigrationStage::Complete);
        assert!(journal_matches_request(
            &journal,
            CredentialResourceType::Host,
            "h-1",
            "system-keychain",
        ));
        assert!(!journal_matches_request(
            &journal,
            CredentialResourceType::Host,
            "h-2",
            "system-keychain",
        ));
        assert!(!journal_matches_request(
            &journal,
            CredentialResourceType::Host,
            "h-1",
            "vault",
        ));
    }
}
