//! Provider instances: the public configuration that points at a model provider.
//!
//! A row contains an endpoint, a protocol, an authentication method, and a reference
//! to a credential. It never contains the credential itself. Loading a row validates
//! its shape only when asked to; the public DTO can always be built, so one damaged
//! instance does not make the provider list unusable.

use reqwest::Url;
use serde::Serialize;
use sqlx::{Pool, Sqlite};

use super::credential::{CredentialBinding, CredentialState};
use super::endpoint::{check_endpoint, EndpointVerdict};
use super::preset::{get as get_preset, ApiProtocol, AuthMethod, ProviderPreset};

/// The columns the provider path needs. Deliberately not `SELECT *`: a UI-only
/// column must not silently become part of the runtime configuration.
const PROVIDER_COLUMNS: &str = "id, preset_id, name, protocol, base_url, auth_method, \
     credential_ref, enabled, allow_plaintext_loopback, status, status_detail, \
     last_tested_at, created_at, updated_at";

/// One provider instance, as stored.
#[derive(Debug, Clone)]
pub struct ProviderInstance {
    pub id: String,
    pub preset_id: String,
    pub name: String,
    pub protocol: String,
    pub base_url: String,
    pub auth_method: String,
    pub enabled: bool,
    pub allow_plaintext_loopback: bool,
    pub status: String,
    pub status_detail: Option<String>,
    pub last_tested_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    credential: CredentialBinding,
}

/// The only provider shape that crosses to the frontend.
///
/// `credential_ref` is absent by construction. `has_credential` and
/// `credential_state` answer what the UI needs without exposing where the secret is
/// stored.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProviderInstancePublic {
    pub id: String,
    pub preset_id: String,
    pub name: String,
    pub protocol: String,
    pub base_url: String,
    pub auth_method: String,
    pub enabled: bool,
    pub allow_plaintext_loopback: bool,
    pub status: String,
    pub status_detail: Option<String>,
    pub last_tested_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub has_credential: bool,
    pub credential_state: CredentialState,
}

#[derive(sqlx::FromRow)]
struct ProviderInstanceRow {
    id: String,
    preset_id: String,
    name: String,
    protocol: String,
    base_url: String,
    auth_method: String,
    credential_ref: Option<String>,
    enabled: bool,
    allow_plaintext_loopback: bool,
    status: String,
    status_detail: Option<String>,
    last_tested_at: Option<i64>,
    created_at: i64,
    updated_at: i64,
}

impl From<ProviderInstanceRow> for ProviderInstance {
    fn from(row: ProviderInstanceRow) -> Self {
        let credential = CredentialBinding::parse(row.credential_ref.as_deref());
        Self {
            id: row.id,
            preset_id: row.preset_id,
            name: row.name,
            protocol: row.protocol,
            base_url: row.base_url,
            auth_method: row.auth_method,
            enabled: row.enabled,
            allow_plaintext_loopback: row.allow_plaintext_loopback,
            status: row.status,
            status_detail: row.status_detail,
            last_tested_at: row.last_tested_at,
            created_at: row.created_at,
            updated_at: row.updated_at,
            credential,
        }
    }
}

impl ProviderInstance {
    /// The parsed credential binding. Callers may locate a secret; they cannot read
    /// one from this type.
    pub fn credential_binding(&self) -> &CredentialBinding {
        &self.credential
    }

    pub fn credential_state(&self) -> CredentialState {
        self.credential.state()
    }

    pub fn has_credential(&self) -> bool {
        self.credential.has_credential()
    }

    /// The preset this instance names.
    pub fn preset(&self) -> Result<&'static ProviderPreset, String> {
        get_preset(&self.preset_id)
            .ok_or_else(|| format!("unknown provider preset `{}`", self.preset_id))
    }

    /// The parsed protocol. Any value other than the P0 protocol is unsupported.
    pub fn protocol(&self) -> Result<ApiProtocol, String> {
        ApiProtocol::parse(&self.protocol).ok_or_else(|| {
            format!(
                "unsupported provider protocol `{}`; P0 supports openai-chat-completions",
                self.protocol
            )
        })
    }

    /// The parsed authentication method.
    pub fn auth_method(&self) -> Result<AuthMethod, String> {
        AuthMethod::parse(&self.auth_method).ok_or_else(|| {
            format!(
                "unsupported provider authentication method `{}`",
                self.auth_method
            )
        })
    }

    /// Validate protocol, preset, authentication and endpoint without requiring the
    /// instance to be enabled or to have a credential.
    pub fn validate_configuration(&self) -> Result<(), String> {
        let preset = self.preset()?;
        let protocol = self.protocol()?;
        if preset.protocol != protocol {
            return Err(format!(
                "provider protocol `{}` does not match preset `{}`",
                protocol.as_str(),
                preset.id
            ));
        }
        let auth_method = self.auth_method()?;
        if !preset.auth_methods.contains(&auth_method) {
            return Err(format!(
                "authentication method `{}` is not allowed by preset `{}`",
                auth_method.as_str(),
                preset.id
            ));
        }
        self.validate_endpoint()
    }

    /// Validate everything needed before a request: enabled, supported protocol and
    /// preset, allowed endpoint, and a credential when the method needs one.
    pub fn validate_for_use(&self) -> Result<(), String> {
        if !self.enabled {
            return Err("the provider instance is disabled".to_string());
        }
        self.validate_configuration()?;
        if self.auth_method()? == AuthMethod::ApiKey {
            match &self.credential {
                CredentialBinding::Absent => {
                    return Err("the provider has no credential configured".to_string())
                }
                CredentialBinding::Damaged { .. } => {
                    return Err("the provider credential reference is damaged".to_string())
                }
                CredentialBinding::Valid(_) => {}
            }
        }
        Ok(())
    }

    /// Test-only spelling used by the provider unit tests.
    #[cfg(test)]
    pub fn validate(&self) -> Result<(), String> {
        self.validate_for_use()
    }

    fn validate_endpoint(&self) -> Result<(), String> {
        match check_endpoint(&self.base_url) {
            EndpointVerdict::Allowed => {}
            EndpointVerdict::Refused(reason) => {
                return Err(format!("the provider endpoint is not allowed: {reason}"))
            }
        }
        let url = Url::parse(&self.base_url)
            .map_err(|_| "the provider endpoint is not a valid URL".to_string())?;
        // The existing endpoint policy allows loopback HTTP. An instance must still
        // opt into cleartext explicitly; consent recorded on a different row is not
        // consent for this one.
        if url.scheme() == "http" && !self.allow_plaintext_loopback {
            return Err(
                "plaintext loopback HTTP requires allow_plaintext_loopback on this provider"
                    .to_string(),
            );
        }
        Ok(())
    }

    /// The public half. No reference and no secret can be represented here.
    pub fn public(&self) -> ProviderInstancePublic {
        ProviderInstancePublic {
            id: self.id.clone(),
            preset_id: self.preset_id.clone(),
            name: self.name.clone(),
            protocol: self.protocol.clone(),
            base_url: self.base_url.clone(),
            auth_method: self.auth_method.clone(),
            enabled: self.enabled,
            allow_plaintext_loopback: self.allow_plaintext_loopback,
            status: self.status.clone(),
            status_detail: self
                .status_detail
                .clone()
                .or_else(|| self.credential.damaged_detail().map(str::to_string)),
            last_tested_at: self.last_tested_at,
            created_at: self.created_at,
            updated_at: self.updated_at,
            has_credential: self.has_credential(),
            credential_state: self.credential_state(),
        }
    }
}

/// Read one provider instance, or `None` when the id is unknown.
pub async fn load(
    pool: &Pool<Sqlite>,
    provider_id: &str,
) -> Result<Option<ProviderInstance>, String> {
    let sql = format!("SELECT {PROVIDER_COLUMNS} FROM ai_provider_instances WHERE id = ?");
    let row = sqlx::query_as::<_, ProviderInstanceRow>(&sql)
        .bind(provider_id)
        .fetch_optional(pool)
        .await
        .map_err(|error| format!("could not read the provider instance: {error}"))?;
    Ok(row.map(ProviderInstance::from))
}

/// Every provider instance, including disabled and damaged rows.
pub async fn list_instances(pool: &Pool<Sqlite>) -> Result<Vec<ProviderInstance>, String> {
    let sql =
        format!("SELECT {PROVIDER_COLUMNS} FROM ai_provider_instances ORDER BY created_at ASC");
    let rows = sqlx::query_as::<_, ProviderInstanceRow>(&sql)
        .fetch_all(pool)
        .await
        .map_err(|error| format!("could not read the provider instances: {error}"))?;
    Ok(rows.into_iter().map(ProviderInstance::from).collect())
}

/// Every provider instance in public form. This is the list command's return shape.
pub async fn list(pool: &Pool<Sqlite>) -> Result<Vec<ProviderInstancePublic>, String> {
    Ok(list_instances(pool)
        .await?
        .into_iter()
        .map(|instance| instance.public())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::SqlitePoolOptions;

    const SCHEMA: &str = "CREATE TABLE ai_provider_instances (
        id TEXT PRIMARY KEY,
        preset_id TEXT NOT NULL,
        name TEXT NOT NULL,
        protocol TEXT NOT NULL,
        base_url TEXT NOT NULL,
        auth_method TEXT NOT NULL,
        credential_ref TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        allow_plaintext_loopback INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'unconfigured',
        status_detail TEXT,
        last_tested_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )";

    fn instance(
        preset_id: &str,
        protocol: &str,
        auth_method: &str,
        credential_ref: Option<&str>,
        base_url: &str,
        enabled: bool,
        allow_plaintext_loopback: bool,
    ) -> ProviderInstance {
        ProviderInstance {
            id: "pi-1".to_string(),
            preset_id: preset_id.to_string(),
            name: "Test provider".to_string(),
            protocol: protocol.to_string(),
            base_url: base_url.to_string(),
            auth_method: auth_method.to_string(),
            enabled,
            allow_plaintext_loopback,
            status: "unconfigured".to_string(),
            status_detail: None,
            last_tested_at: None,
            created_at: 1,
            updated_at: 2,
            credential: CredentialBinding::parse(credential_ref),
        }
    }

    async fn pool_with(schema: &str, insert: Option<(&str, &str)>) -> Pool<Sqlite> {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("in-memory sqlite");
        sqlx::query(schema).execute(&pool).await.expect("schema");
        if let Some((id, credential_ref)) = insert {
            sqlx::query(
                "INSERT INTO ai_provider_instances \
                 (id, preset_id, name, protocol, base_url, auth_method, credential_ref, \
                  enabled, allow_plaintext_loopback, status, status_detail, last_tested_at, \
                  created_at, updated_at) \
                 VALUES (?, 'openai', 'OpenAI work', 'openai-chat-completions', \
                  'https://api.openai.com/v1', 'api-key', ?, 1, 0, 'ready', NULL, NULL, 10, 20)",
            )
            .bind(id)
            .bind(credential_ref)
            .execute(&pool)
            .await
            .expect("insert");
        }
        pool
    }

    #[tokio::test]
    async fn load_reads_every_documented_column() {
        let pool = pool_with(
            SCHEMA,
            Some((
                "pi-1",
                r#"{"formatVersion":1,"kinds":["password"],"provider":"vault","version":2}"#,
            )),
        )
        .await;

        let instance = load(&pool, "pi-1")
            .await
            .expect("load")
            .expect("provider instance");
        assert_eq!(instance.id, "pi-1");
        assert_eq!(instance.preset_id, "openai");
        assert_eq!(instance.name, "OpenAI work");
        assert_eq!(instance.protocol, "openai-chat-completions");
        assert_eq!(instance.base_url, "https://api.openai.com/v1");
        assert_eq!(instance.auth_method, "api-key");
        assert!(instance.enabled);
        assert!(!instance.allow_plaintext_loopback);
        assert_eq!(instance.status, "ready");
        assert_eq!(instance.last_tested_at, None);
        assert_eq!(instance.created_at, 10);
        assert_eq!(instance.updated_at, 20);
        assert_eq!(instance.credential_state(), CredentialState::Configured);
        assert_eq!(
            instance.credential_binding().vault_key("pi-1").as_deref(),
            Some("model:pi-1:2:password")
        );
    }

    #[tokio::test]
    async fn load_fails_when_a_documented_column_is_missing() {
        let table_without_status_detail = SCHEMA.replace("status_detail TEXT,", "");
        let pool = pool_with(&table_without_status_detail, None).await;
        let error = load(&pool, "pi-1")
            .await
            .expect_err("missing column must fail");
        assert!(error.contains("could not read the provider instance"));
    }

    #[tokio::test]
    async fn list_returns_public_dtos_without_the_credential_reference() {
        let pool = pool_with(
            SCHEMA,
            Some((
                "pi-1",
                r#"{"formatVersion":1,"kinds":["password"],"provider":"vault","version":2}"#,
            )),
        )
        .await;

        let providers = list(&pool).await.expect("list");
        assert_eq!(providers.len(), 1);
        assert!(providers[0].has_credential);
        assert_eq!(providers[0].credential_state, CredentialState::Configured);
        let json = serde_json::to_string(&providers[0]).expect("json");
        assert!(json.contains("\"hasCredential\":true"));
        assert!(json.contains("\"credentialState\":\"configured\""));
        assert!(!json.contains("credential_ref"));
        assert!(!json.contains("credentialRef"));
        assert!(!json.contains("model:"));
    }

    #[test]
    fn enabled_protocol_and_preset_are_validated_before_use() {
        let disabled = instance(
            "openai",
            "openai-chat-completions",
            "api-key",
            Some(r#"{"kinds":["password"],"provider":"vault"}"#),
            "https://api.openai.com/v1",
            false,
            false,
        );
        assert!(disabled.validate_configuration().is_ok());
        assert!(disabled.validate().unwrap_err().contains("disabled"));

        let unsupported = instance(
            "openai",
            "anthropic-messages",
            "api-key",
            None,
            "https://api.openai.com/v1",
            true,
            false,
        );
        assert!(unsupported
            .validate()
            .unwrap_err()
            .contains("unsupported provider protocol"));

        let unknown_preset = instance(
            "not-a-preset",
            "openai-chat-completions",
            "api-key",
            None,
            "https://api.openai.com/v1",
            true,
            false,
        );
        assert!(unknown_preset
            .validate()
            .unwrap_err()
            .contains("unknown provider preset"));
    }

    #[test]
    fn endpoint_policy_requires_https_or_explicit_loopback_http() {
        let https = instance(
            "openai",
            "openai-chat-completions",
            "api-key",
            Some(r#"{"kinds":["password"],"provider":"vault"}"#),
            "https://api.openai.com/v1",
            true,
            false,
        );
        assert!(https.validate().is_ok());

        let loopback_without_consent = instance(
            "local-openai-compatible",
            "openai-chat-completions",
            "none",
            None,
            "http://127.0.0.1:11434/v1",
            true,
            false,
        );
        assert!(loopback_without_consent
            .validate()
            .unwrap_err()
            .contains("allow_plaintext_loopback"));

        let loopback_with_consent = instance(
            "local-openai-compatible",
            "openai-chat-completions",
            "none",
            None,
            "http://127.0.0.1:11434/v1",
            true,
            true,
        );
        assert!(loopback_with_consent.validate().is_ok());

        let remote_plaintext = instance(
            "custom-openai-compatible",
            "openai-chat-completions",
            "none",
            None,
            "http://api.example.com/v1",
            true,
            true,
        );
        assert!(remote_plaintext.validate().is_err());

        let secret_query = instance(
            "custom-openai-compatible",
            "openai-chat-completions",
            "none",
            None,
            "https://api.example.com/v1?api_key=sk-live",
            true,
            false,
        );
        let error = secret_query.validate().unwrap_err();
        assert!(!error.contains("sk-live"));
    }

    #[test]
    fn api_key_authentication_requires_a_valid_binding() {
        let missing = instance(
            "openai",
            "openai-chat-completions",
            "api-key",
            None,
            "https://api.openai.com/v1",
            true,
            false,
        );
        assert!(missing
            .validate()
            .unwrap_err()
            .contains("no credential configured"));

        let damaged = instance(
            "openai",
            "openai-chat-completions",
            "api-key",
            Some("not json"),
            "https://api.openai.com/v1",
            true,
            false,
        );
        assert!(damaged
            .validate()
            .unwrap_err()
            .contains("credential reference is damaged"));

        let configured = instance(
            "openai",
            "openai-chat-completions",
            "api-key",
            Some(r#"{"kinds":["password"],"provider":"vault"}"#),
            "https://api.openai.com/v1",
            true,
            false,
        );
        assert!(configured.validate().is_ok());

        let no_auth = instance(
            "local-openai-compatible",
            "openai-chat-completions",
            "none",
            None,
            "http://127.0.0.1:11434/v1",
            true,
            true,
        );
        assert!(no_auth.validate().is_ok());
    }

    #[test]
    fn an_auth_method_outside_the_preset_is_rejected() {
        let openai_without_auth = instance(
            "openai",
            "openai-chat-completions",
            "none",
            None,
            "https://api.openai.com/v1",
            true,
            false,
        );
        assert!(openai_without_auth
            .validate_configuration()
            .unwrap_err()
            .contains("not allowed by preset"));
    }

    #[test]
    fn public_dto_never_contains_the_reference() {
        let provider = instance(
            "openai",
            "openai-chat-completions",
            "api-key",
            Some(r#"{"formatVersion":1,"kinds":["password"],"provider":"vault","version":7}"#),
            "https://api.openai.com/v1",
            true,
            false,
        );
        let public = provider.public();
        assert!(public.has_credential);
        let json = serde_json::to_string(&public).expect("json");
        assert!(!json.contains("credential_ref"));
        assert!(!json.contains("credentialRef"));
        assert!(!json.contains("model:"));
        assert!(!json.contains("formatVersion"));
    }

    #[test]
    fn public_dto_distinguishes_absent_configured_and_damaged_credentials() {
        let absent = instance(
            "local-openai-compatible",
            "openai-chat-completions",
            "none",
            None,
            "http://127.0.0.1:11434/v1",
            true,
            true,
        )
        .public();
        assert!(!absent.has_credential);
        assert_eq!(absent.credential_state, CredentialState::None);
        assert!(serde_json::to_string(&absent)
            .expect("json")
            .contains("\"credentialState\":\"none\""));

        let damaged = instance(
            "openai",
            "openai-chat-completions",
            "api-key",
            Some("not a credential reference"),
            "https://api.openai.com/v1",
            true,
            false,
        )
        .public();
        assert!(!damaged.has_credential);
        assert_eq!(damaged.credential_state, CredentialState::Damaged);
        let json = serde_json::to_string(&damaged).expect("json");
        assert!(json.contains("\"credentialState\":\"damaged\""));
        assert!(!json.contains("not a credential reference"));
    }
}
