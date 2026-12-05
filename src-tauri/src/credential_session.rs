//! Create an SSH session from a saved host row.
//!
//! The renderer sends only a host id. Rust re-reads the owner row, resolves the
//! credential reference through the platform provider (or the vault for legacy
//! rows), and hands the secret directly to the existing SSH constructors. No secret
//! is returned over IPC, and no generic read-secret command is added.

use std::sync::Arc;

use sqlx::{Pool, Sqlite};
use tauri::AppHandle;

use crate::credential_commands::platform_provider;
use crate::credential_migration::MigrationSecretProvider;
#[cfg(test)]
use crate::credential_migration::SecretValue;
use crate::credential_ref::{parse, CredentialRefParse, CredentialResourceType};
use crate::db_import::application_pool;
use crate::session::ssh::{
    register_connection_attempt, run_cancellable_connection, ssh_connection_deadline_with_timeout,
    SshSession,
};
use crate::session::{
    get_session_manager, JumpHostConfig, SessionError, SessionFailure, SessionState,
    TerminalProfile,
};
use crate::vault::vault_read_secret;

#[derive(Debug, sqlx::FromRow)]
struct SavedHostRow {
    id: String,
    hostname: String,
    port: i64,
    username: String,
    auth_type: String,
    certificate: Option<String>,
    credential_ref: Option<String>,
    jump_host_id: Option<String>,
    jump_host_auth_type: Option<String>,
    agent_forwarding: i64,
}

#[derive(Debug, Default)]
struct ResolvedCredentials {
    password: Option<String>,
    private_key: Option<String>,
    passphrase: Option<String>,
    certificate: Option<String>,
}

#[derive(Debug)]
pub(crate) struct SystemRef {
    pub(crate) provider: String,
    pub(crate) version: u64,
    pub(crate) kinds: Vec<String>,
    pub(crate) profile_id: Option<String>,
}

fn credential_error(message: impl Into<String>) -> SessionFailure {
    SessionFailure::bare(SessionError::AuthenticationFailed(message.into()))
}

pub(crate) fn parse_system_ref(raw: &str) -> Result<SystemRef, String> {
    let value: serde_json::Value = serde_json::from_str(raw)
        .map_err(|_| "the stored credential reference is not valid JSON".to_string())?;
    let provider = value
        .get("provider")
        .and_then(|value| value.as_str())
        .ok_or_else(|| "the stored credential reference names no provider".to_string())?;
    if provider == "vault" {
        return Err("this is a vault reference, not a system provider reference".into());
    }
    if ![
        "system-keychain",
        "windows-credential-manager",
        "secret-service",
    ]
    .contains(&provider)
    {
        return Err(format!("unknown credential provider {provider}"));
    }
    if value.get("formatVersion").and_then(|value| value.as_u64()) != Some(2) {
        return Err("the system credential reference is not format version 2".into());
    }
    let version = value
        .get("version")
        .and_then(|value| value.as_u64())
        .ok_or_else(|| "the system credential reference has no generation".to_string())?;
    let kinds: Vec<String> = value
        .get("kinds")
        .and_then(|value| value.as_array())
        .ok_or_else(|| "the system credential reference has no kinds".to_string())?
        .iter()
        .filter_map(|value| value.as_str().map(ToOwned::to_owned))
        .collect();
    if kinds.is_empty() {
        return Err("the system credential reference names no kinds".into());
    }
    Ok(SystemRef {
        provider: provider.to_string(),
        version,
        kinds,
        profile_id: value
            .get("profileId")
            .and_then(|value| value.as_str())
            .map(ToOwned::to_owned),
    })
}

async fn read_system_kind(
    provider: &Arc<dyn MigrationSecretProvider>,
    resource_type: CredentialResourceType,
    resource_id: &str,
    version: u64,
    kind: &str,
) -> Result<Option<String>, SessionFailure> {
    provider
        .read(resource_type, resource_id, version, kind)
        .await
        .map(|value| value.map(|value| value.to_string()))
        .map_err(|error| credential_error(format!("reading the stored {kind} failed: {error}")))
}

async fn read_vault_kind(
    resource_type: CredentialResourceType,
    resource_id: &str,
    version: u64,
    kind: &str,
) -> Result<Option<String>, SessionFailure> {
    let namespace = resource_type.as_str();
    let key = if version == 0 {
        format!("{namespace}:{resource_id}:{kind}")
    } else {
        format!("{namespace}:{resource_id}:{version}:{kind}")
    };
    let result = tokio::task::spawn_blocking(move || vault_read_secret(&key))
        .await
        .map_err(|error| credential_error(format!("the vault read task failed: {error}")))?;
    match result {
        Ok(value) => Ok(Some(value)),
        Err(crate::vault::VaultReadError::NotFound) => Ok(None),
        Err(error) => Err(credential_error(format!(
            "the stored credential could not be read: {}",
            error.kind()
        ))),
    }
}

async fn read_resolved_kind(
    provider: Option<&Arc<dyn MigrationSecretProvider>>,
    resource_type: CredentialResourceType,
    resource_id: &str,
    version: u64,
    kind: &str,
) -> Result<Option<String>, SessionFailure> {
    match provider {
        Some(provider) => {
            read_system_kind(provider, resource_type, resource_id, version, kind).await
        }
        None => read_vault_kind(resource_type, resource_id, version, kind).await,
    }
}

async fn resolve_saved_host(
    app: &AppHandle,
    row: &SavedHostRow,
    resource_type: CredentialResourceType,
) -> Result<ResolvedCredentials, SessionFailure> {
    if row.auth_type == "agent" {
        return Ok(ResolvedCredentials::default());
    }
    let raw = row
        .credential_ref
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| credential_error("the host has no stored credential"))?;

    let (provider_id, version, kinds) = match parse(Some(raw), resource_type) {
        CredentialRefParse::Valid(reference) => (
            reference.provider,
            reference.version.unwrap_or(0),
            reference.kinds,
        ),
        CredentialRefParse::Absent => {
            return Err(credential_error("the host has no stored credential"))
        }
        CredentialRefParse::Problem(
            crate::credential_ref::CredentialRefProblem::ProviderUnavailable(provider),
        ) => {
            let system = parse_system_ref(raw).map_err(|error| {
                credential_error(format!("the stored credential is unusable: {error}"))
            })?;
            if system.provider != provider {
                return Err(credential_error(
                    "the stored provider changed while reading",
                ));
            }
            (system.provider, system.version, system.kinds)
        }
        CredentialRefParse::Problem(problem) => {
            return Err(credential_error(format!(
                "the stored credential is unusable: {}",
                problem.detail()
            )))
        }
    };

    let provider = if provider_id == "vault" {
        None
    } else {
        let local_profile =
            crate::credential_keychain::local_profile_id(app).map_err(credential_error)?;
        if let Ok(system) = parse_system_ref(raw) {
            if system
                .profile_id
                .as_deref()
                .is_some_and(|bound| bound != local_profile)
            {
                return Err(credential_error(
                    "the stored credential is bound to a different device profile",
                ));
            }
        }
        Some(platform_provider(&provider_id, &local_profile).map_err(credential_error)?)
    };

    resolve_with_provider(row, resource_type, version, &kinds, provider).await
}

#[allow(clippy::too_many_arguments)]
async fn resolve_with_provider(
    row: &SavedHostRow,
    resource_type: CredentialResourceType,
    version: u64,
    kinds: &[String],
    provider: Option<Arc<dyn MigrationSecretProvider>>,
) -> Result<ResolvedCredentials, SessionFailure> {
    let mut resolved = ResolvedCredentials::default();
    match row.auth_type.as_str() {
        "password" => {
            if !kinds.iter().any(|kind| kind == "password") {
                return Err(credential_error("the reference stores no password"));
            }
            resolved.password = read_resolved_kind(
                provider.as_ref(),
                resource_type,
                &row.id,
                version,
                "password",
            )
            .await?;
        }
        "key" => {
            if !kinds.iter().any(|kind| kind == "privateKey") {
                return Err(credential_error("the reference stores no private key"));
            }
            resolved.private_key = read_resolved_kind(
                provider.as_ref(),
                resource_type,
                &row.id,
                version,
                "privateKey",
            )
            .await?;
            resolved.passphrase = if kinds.iter().any(|kind| kind == "passphrase") {
                read_resolved_kind(
                    provider.as_ref(),
                    resource_type,
                    &row.id,
                    version,
                    "passphrase",
                )
                .await?
            } else {
                None
            };
        }
        "cert" => {
            if !kinds.iter().any(|kind| kind == "privateKey") {
                return Err(credential_error("the reference stores no private key"));
            }
            resolved.certificate = row.certificate.clone();
            resolved.private_key = read_resolved_kind(
                provider.as_ref(),
                resource_type,
                &row.id,
                version,
                "privateKey",
            )
            .await?;
            resolved.passphrase = if kinds.iter().any(|kind| kind == "passphrase") {
                read_resolved_kind(
                    provider.as_ref(),
                    resource_type,
                    &row.id,
                    version,
                    "passphrase",
                )
                .await?
            } else {
                None
            };
        }
        other => {
            return Err(credential_error(format!(
                "the saved host uses unsupported authentication {other}"
            )))
        }
    }
    if matches!(row.auth_type.as_str(), "password" | "key" | "cert")
        && resolved.password.is_none()
        && resolved.private_key.is_none()
    {
        return Err(credential_error(
            "the provider returned no secret for this host",
        ));
    }
    Ok(resolved)
}

fn jump_config(
    jump: &SavedHostRow,
    credentials: ResolvedCredentials,
    target_auth_type: &str,
    expected_host_key: Option<String>,
) -> JumpHostConfig {
    JumpHostConfig {
        host: jump.hostname.clone(),
        port: jump.port as u16,
        username: jump.username.clone(),
        auth_type: jump.auth_type.clone(),
        password: credentials.password,
        private_key: credentials.private_key,
        certificate: credentials.certificate,
        expected_host_key,
        target_auth_type: Some(target_auth_type.to_string()),
    }
}

async fn load_host(pool: &Pool<Sqlite>, id: &str) -> Result<SavedHostRow, SessionFailure> {
    sqlx::query_as::<_, SavedHostRow>(
        "SELECT id, hostname, port, username, auth_type, certificate, credential_ref, \
                jump_host_id, jump_host_auth_type, agent_forwarding \
         FROM hosts WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
    .map_err(|error| credential_error(format!("the host row could not be read: {error}")))?
    .ok_or_else(|| credential_error("the saved host no longer exists"))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn session_create_ssh_saved(
    app: AppHandle,
    host_id: String,
    expected_host_key: Option<String>,
    expected_jump_host_key: Option<String>,
    agent_forwarding: Option<bool>,
    cols: u16,
    rows: u16,
    profile: Option<TerminalProfile>,
    attempt_id: Option<String>,
    connection_timeout_ms: Option<u64>,
) -> Result<String, SessionFailure> {
    let pool = application_pool(&app).await.map_err(credential_error)?;
    let host = load_host(&pool, &host_id).await?;
    if !(1..=65535).contains(&host.port) {
        return Err(credential_error("the saved host has an invalid port"));
    }
    let target = resolve_saved_host(&app, &host, CredentialResourceType::Host).await?;
    let jump = if let Some(jump_id) = host.jump_host_id.as_deref() {
        let mut jump_row = load_host(&pool, jump_id).await?;
        if let Some(auth_override) = host.jump_host_auth_type.as_deref() {
            jump_row.auth_type = auth_override.to_string();
        }
        let jump_credentials =
            resolve_saved_host(&app, &jump_row, CredentialResourceType::Host).await?;
        Some(jump_config(
            &jump_row,
            jump_credentials,
            &host.auth_type,
            expected_jump_host_key,
        ))
    } else {
        None
    };

    let attempt = register_connection_attempt(attempt_id.as_deref());
    let deadline = ssh_connection_deadline_with_timeout(connection_timeout_ms);
    let forwarding = agent_forwarding.unwrap_or(host.agent_forwarding != 0);
    let session = if let Some(jump) = jump {
        run_cancellable_connection(
            attempt.cancellation(),
            SshSession::new_with_jump(
                app,
                host.hostname,
                host.port as u16,
                host.username,
                target.password,
                target.private_key,
                target.certificate,
                jump,
                expected_host_key,
                forwarding,
                cols,
                rows,
                profile,
                deadline,
            ),
            || SessionFailure::bare(SessionError::ConnectionCancelled),
        )
        .await?
    } else {
        let future = match host.auth_type.as_str() {
            "password" => SshSession::new_with_password(
                app,
                host.hostname,
                host.port as u16,
                host.username,
                target.password.unwrap_or_default(),
                expected_host_key,
                forwarding,
                cols,
                rows,
                profile,
                deadline,
            ),
            "key" => SshSession::new_with_key(
                app,
                host.hostname,
                host.port as u16,
                host.username,
                target.private_key.unwrap_or_default(),
                target.passphrase,
                expected_host_key,
                forwarding,
                cols,
                rows,
                profile,
                deadline,
            ),
            "cert" => SshSession::new_with_cert(
                app,
                host.hostname,
                host.port as u16,
                host.username,
                target.certificate.unwrap_or_default(),
                target.private_key.unwrap_or_default(),
                target.passphrase,
                expected_host_key,
                forwarding,
                cols,
                rows,
                profile,
                deadline,
            ),
            "agent" => SshSession::new_with_agent(
                app,
                host.hostname,
                host.port as u16,
                host.username,
                expected_host_key,
                forwarding,
                cols,
                rows,
                profile,
                deadline,
            ),
            other => return Err(credential_error(format!("unsupported auth type {other}"))),
        };
        run_cancellable_connection(attempt.cancellation(), future, || {
            SessionFailure::bare(SessionError::ConnectionCancelled)
        })
        .await?
    };
    let session_id = session.session_id().to_string();
    let manager = get_session_manager();
    if !manager.register_session(SessionState::Ssh(session)).await {
        return Err(SessionFailure::bare(SessionError::ConnectionCancelled));
    }
    Ok(session_id)
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;

    use async_trait::async_trait;

    use super::*;

    #[derive(Default)]
    struct MemoryProvider {
        values: Mutex<HashMap<String, String>>,
    }

    impl MemoryProvider {
        fn insert(
            &self,
            resource_type: CredentialResourceType,
            id: &str,
            version: u64,
            kind: &str,
            value: &str,
        ) {
            self.values.lock().unwrap().insert(
                format!("{}:{}:{}:{}", resource_type.as_str(), id, version, kind),
                value.to_string(),
            );
        }
    }

    #[async_trait]
    impl MigrationSecretProvider for MemoryProvider {
        fn provider_id(&self) -> &str {
            "system-keychain"
        }

        async fn reserve_version(
            &self,
            _resource_type: CredentialResourceType,
            _resource_id: &str,
            _version: u64,
            _operation_id: &str,
        ) -> Result<bool, String> {
            Ok(true)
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
                .unwrap()
                .get(&format!(
                    "{}:{}:{}:{}",
                    resource_type.as_str(),
                    resource_id,
                    version,
                    kind
                ))
                .map(|value| zeroize::Zeroizing::new(value.clone())))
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

    fn row(auth_type: &str, certificate: Option<&str>) -> SavedHostRow {
        SavedHostRow {
            id: "h-1".into(),
            hostname: "example.test".into(),
            port: 22,
            username: "root".into(),
            auth_type: auth_type.into(),
            certificate: certificate.map(ToOwned::to_owned),
            credential_ref: Some(
                r#"{"formatVersion":2,"provider":"system-keychain","profileId":"00000000-0000-0000-0000-000000000001","version":3,"kinds":["password"]}"#
                    .into(),
            ),
            jump_host_id: None,
            jump_host_auth_type: None,
            agent_forwarding: 0,
        }
    }

    #[tokio::test]
    async fn resolves_the_current_secret_for_password_key_and_certificate_auth() {
        let provider = MemoryProvider::default();
        provider.insert(CredentialResourceType::Host, "h-1", 3, "password", "p@ss");
        provider.insert(CredentialResourceType::Host, "h-1", 3, "privateKey", "KEY");
        provider.insert(
            CredentialResourceType::Host,
            "h-1",
            3,
            "passphrase",
            "phrase",
        );
        let provider: Arc<dyn MigrationSecretProvider> = Arc::new(provider);

        let password = resolve_with_provider(
            &row("password", None),
            CredentialResourceType::Host,
            3,
            &["password".into()],
            Some(Arc::clone(&provider)),
        )
        .await
        .unwrap();
        assert_eq!(password.password.as_deref(), Some("p@ss"));

        let key = resolve_with_provider(
            &row("key", None),
            CredentialResourceType::Host,
            3,
            &["privateKey".into(), "passphrase".into()],
            Some(Arc::clone(&provider)),
        )
        .await
        .unwrap();
        assert_eq!(key.private_key.as_deref(), Some("KEY"));
        assert_eq!(key.passphrase.as_deref(), Some("phrase"));

        let cert = resolve_with_provider(
            &row("cert", Some("CERT")),
            CredentialResourceType::Host,
            3,
            &["privateKey".into()],
            Some(provider),
        )
        .await
        .unwrap();
        assert_eq!(cert.certificate.as_deref(), Some("CERT"));
        assert_eq!(cert.private_key.as_deref(), Some("KEY"));
    }

    #[tokio::test]
    async fn a_reconnect_reads_the_current_generation_value() {
        let provider = Arc::new(MemoryProvider::default());
        provider.insert(CredentialResourceType::Host, "h-1", 3, "password", "old");
        let first = resolve_with_provider(
            &row("password", None),
            CredentialResourceType::Host,
            3,
            &["password".into()],
            Some(provider.clone()),
        )
        .await
        .unwrap();
        assert_eq!(first.password.as_deref(), Some("old"));

        provider.insert(CredentialResourceType::Host, "h-1", 3, "password", "new");
        let second = resolve_with_provider(
            &row("password", None),
            CredentialResourceType::Host,
            3,
            &["password".into()],
            Some(provider),
        )
        .await
        .unwrap();
        assert_eq!(second.password.as_deref(), Some("new"));
    }

    #[test]
    fn jump_config_carries_the_resolved_jump_secret_and_target_auth() {
        let jump = row("password", None);
        let config = jump_config(
            &jump,
            ResolvedCredentials {
                password: Some("jump-secret".into()),
                ..ResolvedCredentials::default()
            },
            "key",
            Some("HOSTKEY".into()),
        );
        assert_eq!(config.password.as_deref(), Some("jump-secret"));
        assert_eq!(config.target_auth_type.as_deref(), Some("key"));
        assert_eq!(config.expected_host_key.as_deref(), Some("HOSTKEY"));
    }

    #[tokio::test]
    async fn an_ssh_key_resource_reads_its_private_key_from_the_same_provider() {
        let provider = Arc::new(MemoryProvider::default());
        provider.insert(
            CredentialResourceType::SshKey,
            "k-1",
            2,
            "privateKey",
            "PRIVATE",
        );
        let mut key_row = row("key", None);
        key_row.id = "k-1".into();
        let resolved = resolve_with_provider(
            &key_row,
            CredentialResourceType::SshKey,
            2,
            &["privateKey".into()],
            Some(provider),
        )
        .await
        .unwrap();
        assert_eq!(resolved.private_key.as_deref(), Some("PRIVATE"));
    }

    #[test]
    fn system_ref_requires_format_two_generation_and_profile_binding() {
        let parsed = parse_system_ref(
            r#"{"formatVersion":2,"provider":"system-keychain","profileId":"00000000-0000-0000-0000-000000000001","version":3,"kinds":["password"]}"#,
        )
        .unwrap();
        assert_eq!(parsed.provider, "system-keychain");
        assert_eq!(parsed.version, 3);
        assert_eq!(parsed.kinds, vec!["password"]);
        assert!(parse_system_ref(
            r#"{"formatVersion":1,"provider":"system-keychain","version":3,"kinds":["password"]}"#
        )
        .is_err());
    }
}
