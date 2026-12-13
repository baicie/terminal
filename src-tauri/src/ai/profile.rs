//! Reading a model profile straight from the application database.
//!
//! ## Why the backend reads the row instead of trusting the request
//!
//! The frontend could send the endpoint, model id and limits with every generate
//! call, and the backend could pass them to `reqwest` unchanged. That would make
//! the IPC boundary decorative: the thing being validated would travel in the same
//! message as the validation. Instead the request carries only a `profile_id`, and
//! this module resolves the rest from SQLite — the same row the settings page wrote.
//!
//! What that buys, concretely: a profile switched off in Settings mid-run is refused
//! even if the dock still holds an older copy; an endpoint that fails the plaintext
//! check is refused even though the UI already checked it (the check that matters is
//! the one next to the socket); and the API key is found by the *stored* reference
//! rather than by an id the caller chose.
//!
//! ## The secret is located, never returned
//!
//! [`Profile::secret_key`] is the vault key a stored API key lives under, or `None`.
//! Nothing on this type can hold a key, so no code path here can leak one.

use serde::Serialize;
use sqlx::{Pool, Sqlite};

use super::preset::{get as get_preset, ApiProtocol};
use crate::credential_ref::{
    parse as parse_credential_ref, CredentialRefParse, CredentialResourceType,
};

/// The columns the backend needs from `ai_model_profiles`.
///
/// Deliberately not `SELECT *`: a column added for a UI concern should not silently
/// become part of the AI request path.
const PROFILE_COLUMNS: &str = "id, name, provider, endpoint, model_id, temperature, \
     max_output_tokens, timeout_ms, streaming, secret_ref, enabled";

/// The highest reference version this build can resolve.
///
/// The version segment a pre-versioning reference resolves to.
const LEGACY_VERSION: u64 = 0;

/// One model profile, as stored.
#[derive(Debug, Clone)]
pub struct Profile {
    pub id: String,
    /// Set when the row came from `ai_model_profiles_v2`; `None` is a legacy row.
    pub provider_instance_id: Option<String>,
    pub provider: String,
    pub endpoint: String,
    pub model_id: String,
    pub temperature: Option<f64>,
    pub reasoning_effort: Option<String>,
    pub max_output_tokens: i64,
    pub timeout_ms: i64,
    pub streaming: bool,
    pub enabled: bool,
    secret: SecretRef,
}

/// What a row's `secret_ref` said, after parsing.
#[derive(Debug, Clone, PartialEq, Eq)]
enum SecretRef {
    /// No key stored. Valid for a local endpoint.
    None,
    /// A readable reference. `provider` is `vault` or a system provider.
    Key {
        provider: String,
        version: u64,
        profile_id: Option<String>,
    },
    /// A reference that cannot be trusted. Refused rather than treated as "no key":
    /// sending an unauthenticated request would turn a damaged row into a 401 the
    /// user cannot explain, exactly the ambiguity Phase 10.1 removed elsewhere.
    Damaged(String),
}

impl Profile {
    /// The id whose Vault namespace owns this profile's secret.
    ///
    /// Legacy rows used the profile id. Migrated Provider Core instances reuse the
    /// legacy profile id, so the key continues to resolve; new instances use their
    /// own id.
    fn credential_owner_id(&self) -> &str {
        self.provider_instance_id
            .as_deref()
            .unwrap_or(self.id.as_str())
    }

    /// The vault key a stored API key lives under, or `None` when there is none.
    ///
    /// The shape is the credential boundary's `model:<id>:<version>:password`;
    /// version 0 omits the segment, matching `vaultKey` in the frontend.
    pub fn secret_key(&self) -> Option<String> {
        match &self.secret {
            SecretRef::Key {
                provider, version, ..
            } if provider == "vault" && *version == LEGACY_VERSION => {
                Some(format!("model:{}:password", self.credential_owner_id()))
            }
            SecretRef::Key {
                provider, version, ..
            } if provider == "vault" => Some(format!(
                "model:{}:{version}:password",
                self.credential_owner_id()
            )),
            SecretRef::Key { .. } | SecretRef::None | SecretRef::Damaged(_) => None,
        }
    }

    /// A system-provider reference, or `None` for vault/no key/damage.
    pub fn secret_system(&self) -> Option<(&str, u64, Option<&str>)> {
        match &self.secret {
            SecretRef::Key {
                provider,
                version,
                profile_id,
            } if provider != "vault" => Some((provider, *version, profile_id.as_deref())),
            _ => None,
        }
    }

    /// Why the stored reference cannot be used, when that is the case.
    pub fn secret_problem(&self) -> Option<&str> {
        match &self.secret {
            SecretRef::Damaged(reason) => Some(reason.as_str()),
            _ => None,
        }
    }

    /// The public half — what a list command may return.
    pub fn public(&self) -> ProfilePublic {
        ProfilePublic {
            id: self.id.clone(),
            provider_instance_id: self.provider_instance_id.clone(),
            provider: self.provider.clone(),
            endpoint: self.endpoint.clone(),
            model_id: self.model_id.clone(),
            temperature: self.temperature,
            reasoning_effort: self.reasoning_effort.clone(),
            max_output_tokens: self.max_output_tokens,
            timeout_ms: self.timeout_ms,
            streaming: self.streaming,
            enabled: self.enabled,
            has_key: matches!(self.secret, SecretRef::Key { .. }),
        }
    }
}

/// A profile without its reference. This is the only profile shape that crosses
/// back to the frontend.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProfilePublic {
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_instance_id: Option<String>,
    pub provider: String,
    pub endpoint: String,
    pub model_id: String,
    pub temperature: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<String>,
    pub max_output_tokens: i64,
    pub timeout_ms: i64,
    pub streaming: bool,
    pub enabled: bool,
    /// Whether a key is stored — answered without reading it.
    pub has_key: bool,
}

#[derive(sqlx::FromRow)]
struct ProfileRow {
    id: String,
    provider: String,
    endpoint: String,
    model_id: String,
    temperature: Option<f64>,
    max_output_tokens: i64,
    timeout_ms: i64,
    streaming: bool,
    secret_ref: Option<String>,
    enabled: bool,
    #[allow(dead_code)]
    name: String,
}

impl From<ProfileRow> for Profile {
    fn from(row: ProfileRow) -> Self {
        Self {
            secret: parse_secret_ref(row.secret_ref.as_deref()),
            id: row.id,
            provider_instance_id: None,
            provider: row.provider,
            endpoint: row.endpoint,
            model_id: row.model_id,
            temperature: row.temperature,
            reasoning_effort: None,
            max_output_tokens: row.max_output_tokens,
            timeout_ms: row.timeout_ms,
            streaming: row.streaming,
            enabled: row.enabled,
        }
    }
}

/// The v2 row plus the Provider Core fields the runtime needs.
///
/// The join is deliberately explicit: a missing instance must not make a profile
/// look like a legacy row with a different endpoint.
const V2_PROFILE_COLUMNS: &str = "p.id, p.name, p.model_id, p.temperature, \
     p.reasoning_effort, \
     p.max_output_tokens, p.timeout_ms, p.streaming, p.enabled, \
     p.provider_instance_id, i.preset_id, i.protocol, i.base_url, i.credential_ref, \
     i.enabled AS instance_enabled";

#[derive(sqlx::FromRow)]
struct V2ProfileRow {
    id: String,
    model_id: String,
    temperature: Option<f64>,
    reasoning_effort: Option<String>,
    max_output_tokens: i64,
    timeout_ms: i64,
    streaming: bool,
    enabled: bool,
    provider_instance_id: String,
    preset_id: String,
    protocol: String,
    base_url: String,
    credential_ref: Option<String>,
    instance_enabled: bool,
    #[allow(dead_code)]
    name: String,
}

impl From<V2ProfileRow> for Profile {
    fn from(row: V2ProfileRow) -> Self {
        let protocol_supported = ApiProtocol::parse(&row.protocol).is_some_and(|protocol| {
            get_preset(&row.preset_id).is_some_and(|preset| preset.protocol == protocol)
        });
        let provider = if row.preset_id.starts_with("anthropic") {
            "anthropic"
        } else if row.preset_id.starts_with("local") {
            "local"
        } else {
            "openai-compatible"
        };
        Self {
            secret: parse_secret_ref(row.credential_ref.as_deref()),
            id: row.id,
            provider_instance_id: Some(row.provider_instance_id),
            provider: provider.to_string(),
            endpoint: row.base_url,
            model_id: row.model_id,
            temperature: row.temperature,
            reasoning_effort: row.reasoning_effort,
            max_output_tokens: row.max_output_tokens,
            timeout_ms: row.timeout_ms,
            streaming: row.streaming,
            enabled: row.enabled && row.instance_enabled && protocol_supported,
        }
    }
}

/// Parse a stored reference, distinguishing "none" from "damaged".
///
/// The same canonical shape the import boundary accepts: `provider: "vault"`, a
/// non-empty `kinds` array that must include `password`, and an optional `version`.
/// Anything else is damage, not absence.
fn parse_secret_ref(raw: Option<&str>) -> SecretRef {
    match parse_credential_ref(raw, CredentialResourceType::Model) {
        CredentialRefParse::Absent => SecretRef::None,
        CredentialRefParse::Valid(reference) => SecretRef::Key {
            provider: reference.provider,
            version: reference.version.unwrap_or(LEGACY_VERSION),
            profile_id: None,
        },
        CredentialRefParse::Problem(
            crate::credential_ref::CredentialRefProblem::ProviderUnavailable(provider),
        ) => {
            // This build *does* have a system provider on its own platform; the
            // shared parser still reports it unavailable because the frontend cannot
            // read OS secrets. The AI path resolves it in Rust, so keep the provider
            // and generation instead of treating a working key as damage.
            match raw.and_then(|value| serde_json::from_str::<serde_json::Value>(value).ok()) {
                Some(value)
                    if value
                        .get("kinds")
                        .and_then(|v| v.as_array())
                        .is_some_and(|kinds| {
                            kinds.iter().any(|kind| kind.as_str() == Some("password"))
                        })
                        && value.get("version").and_then(|v| v.as_u64()).is_some() =>
                {
                    SecretRef::Key {
                        provider,
                        version: value["version"].as_u64().unwrap_or(0),
                        profile_id: value
                            .get("profileId")
                            .and_then(|v| v.as_str())
                            .map(ToOwned::to_owned),
                    }
                }
                _ => SecretRef::Damaged("the system credential reference is malformed".into()),
            }
        }
        CredentialRefParse::Problem(problem) => SecretRef::Damaged(problem.detail()),
    }
}

fn missing_v2_table(error: &str) -> bool {
    error.contains("no such table: ai_model_profiles_v2")
        || error.contains("no such table: ai_provider_instances")
}

async fn load_v2(pool: &Pool<Sqlite>, profile_id: &str) -> Result<Option<Profile>, String> {
    let sql = format!(
        "SELECT {V2_PROFILE_COLUMNS} FROM ai_model_profiles_v2 p \
         JOIN ai_provider_instances i ON i.id = p.provider_instance_id \
         WHERE p.id = ?"
    );
    let row = sqlx::query_as::<_, V2ProfileRow>(&sql)
        .bind(profile_id)
        .fetch_optional(pool)
        .await
        .map_err(|error| format!("could not read the provider profile: {error}"))?;
    Ok(row.map(Profile::from))
}

async fn list_v2(pool: &Pool<Sqlite>) -> Result<Vec<Profile>, String> {
    let sql = format!(
        "SELECT {V2_PROFILE_COLUMNS} FROM ai_model_profiles_v2 p \
         JOIN ai_provider_instances i ON i.id = p.provider_instance_id \
         ORDER BY p.created_at ASC"
    );
    let rows = sqlx::query_as::<_, V2ProfileRow>(&sql)
        .fetch_all(pool)
        .await
        .map_err(|error| format!("could not read the provider profiles: {error}"))?;
    Ok(rows.into_iter().map(Profile::from).collect())
}

async fn load_legacy(pool: &Pool<Sqlite>, profile_id: &str) -> Result<Option<Profile>, String> {
    let sql = format!("SELECT {PROFILE_COLUMNS} FROM ai_model_profiles WHERE id = ?");
    let row = sqlx::query_as::<_, ProfileRow>(&sql)
        .bind(profile_id)
        .fetch_optional(pool)
        .await
        .map_err(|error| format!("could not read the model profile: {error}"))?;
    Ok(row.map(Profile::from))
}

async fn list_legacy(pool: &Pool<Sqlite>) -> Result<Vec<Profile>, String> {
    let sql = format!("SELECT {PROFILE_COLUMNS} FROM ai_model_profiles ORDER BY created_at ASC");
    let rows = sqlx::query_as::<_, ProfileRow>(&sql)
        .fetch_all(pool)
        .await
        .map_err(|error| format!("could not read the model profiles: {error}"))?;
    Ok(rows.into_iter().map(Profile::from).collect())
}

/// Read one profile, preferring Provider Core v2 and falling back to the legacy row.
pub async fn load(pool: &Pool<Sqlite>, profile_id: &str) -> Result<Option<Profile>, String> {
    match load_v2(pool, profile_id).await {
        Ok(Some(profile)) => Ok(Some(profile)),
        Ok(None) => load_legacy(pool, profile_id).await,
        Err(error) if missing_v2_table(&error) => load_legacy(pool, profile_id).await,
        Err(error) => Err(error),
    }
}

/// Every profile, public half only.
///
/// A partial migration must not hide a profile. The union keeps every v2 row and
/// appends any legacy row whose id has not been migrated yet.
pub async fn list(pool: &Pool<Sqlite>) -> Result<Vec<ProfilePublic>, String> {
    let v2 = match list_v2(pool).await {
        Ok(rows) => rows,
        Err(error) if missing_v2_table(&error) => Vec::new(),
        Err(error) => return Err(error),
    };
    let legacy = list_legacy(pool).await?;
    let mut seen: std::collections::HashSet<String> =
        v2.iter().map(|profile| profile.id.clone()).collect();
    let mut profiles = v2;
    for profile in legacy {
        if seen.insert(profile.id.clone()) {
            profiles.push(profile);
        }
    }
    profiles.sort_by_key(|profile| profile.id.clone());
    Ok(profiles
        .into_iter()
        .map(|profile| profile.public())
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_reference_is_absent_not_damaged() {
        assert_eq!(parse_secret_ref(None), SecretRef::None);
        assert_eq!(parse_secret_ref(Some("")), SecretRef::None);
        assert_eq!(parse_secret_ref(Some("   ")), SecretRef::None);
    }

    #[test]
    fn a_versioned_reference_names_the_versioned_vault_key() {
        let parsed = parse_secret_ref(Some(
            r#"{"kinds":["password"],"provider":"vault","version":3}"#,
        ));
        assert_eq!(
            parsed,
            SecretRef::Key {
                provider: "vault".into(),
                version: 3,
                profile_id: None,
            }
        );
    }

    #[test]
    fn an_unversioned_reference_uses_the_legacy_key_shape() {
        // Pre-10.1 keys carry no version segment; reconstructing them exactly is what
        // lets a profile saved by an older build keep working.
        let parsed = parse_secret_ref(Some(r#"{"kinds":["password"],"provider":"vault"}"#));
        assert_eq!(
            parsed,
            SecretRef::Key {
                provider: "vault".into(),
                version: 0,
                profile_id: None,
            }
        );
        let profile = Profile {
            id: "p-1".into(),
            provider_instance_id: None,
            provider: "local".into(),
            endpoint: "http://127.0.0.1:11434/v1".into(),
            model_id: "llama3".into(),
            temperature: None,
            reasoning_effort: None,
            max_output_tokens: 64,
            timeout_ms: 1000,
            streaming: false,
            enabled: true,
            secret: parsed,
        };
        assert_eq!(profile.secret_key().as_deref(), Some("model:p-1:password"));
        assert_eq!(profile.secret_problem(), None);
    }

    #[test]
    fn a_system_reference_keeps_its_provider_and_generation_for_rust_reads() {
        let parsed = parse_secret_ref(Some(
            r#"{"formatVersion":2,"kinds":["password"],"provider":"system-keychain","profileId":"b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10","version":3}"#,
        ));
        assert_eq!(
            parsed,
            SecretRef::Key {
                provider: "system-keychain".into(),
                version: 3,
                profile_id: Some("b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10".into()),
            }
        );
        let profile = Profile {
            id: "p-1".into(),
            provider_instance_id: None,
            provider: "local".into(),
            endpoint: "http://127.0.0.1:11434/v1".into(),
            model_id: "llama3".into(),
            temperature: None,
            reasoning_effort: None,
            max_output_tokens: 64,
            timeout_ms: 1000,
            streaming: false,
            enabled: true,
            secret: parsed,
        };
        assert!(profile.secret_key().is_none());
        assert_eq!(
            profile.secret_system(),
            Some((
                "system-keychain",
                3,
                Some("b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10")
            ))
        );
    }

    #[test]
    fn a_provider_profile_reads_the_key_under_its_instance_namespace() {
        let parsed = parse_secret_ref(Some(
            r#"{"kinds":["password"],"provider":"vault","version":3}"#,
        ));
        let profile = Profile {
            id: "profile-1".into(),
            provider_instance_id: Some("instance-1".into()),
            provider: "openai-compatible".into(),
            endpoint: "https://api.example.com/v1".into(),
            model_id: "gpt".into(),
            temperature: None,
            reasoning_effort: Some("high".into()),
            max_output_tokens: 64,
            timeout_ms: 1000,
            streaming: true,
            enabled: true,
            secret: parsed,
        };
        assert_eq!(
            profile.secret_key().as_deref(),
            Some("model:instance-1:3:password")
        );
    }

    #[test]
    fn a_v2_profile_with_an_unsupported_preset_is_disabled() {
        let unsupported = V2ProfileRow {
            id: "p-1".into(),
            name: "Legacy Anthropic".into(),
            model_id: "claude".into(),
            temperature: None,
            reasoning_effort: None,
            max_output_tokens: 64,
            timeout_ms: 1000,
            streaming: true,
            enabled: true,
            provider_instance_id: "p-1".into(),
            preset_id: "anthropic-messages".into(),
            protocol: "openai-chat-completions".into(),
            base_url: "https://api.anthropic.com/v1".into(),
            credential_ref: None,
            instance_enabled: true,
        };
        assert!(!Profile::from(unsupported).enabled);

        let supported = V2ProfileRow {
            preset_id: "custom-openai-compatible".into(),
            base_url: "https://api.example.com/v1".into(),
            ..V2ProfileRow {
                id: "p-2".into(),
                name: "Custom".into(),
                model_id: "gpt".into(),
                temperature: None,
                reasoning_effort: None,
                max_output_tokens: 64,
                timeout_ms: 1000,
                streaming: true,
                enabled: true,
                provider_instance_id: "instance-2".into(),
                preset_id: String::new(),
                protocol: "openai-chat-completions".into(),
                base_url: String::new(),
                credential_ref: None,
                instance_enabled: true,
            }
        };
        assert!(Profile::from(supported).enabled);
    }

    #[test]
    fn every_damaged_shape_is_reported_rather_than_read_as_no_key() {
        let cases = [
            ("not json at all", "not valid JSON"),
            (r#"{"kinds":["password"]}"#, "names no provider"),
            (
                r#"{"kinds":["privateKey"],"provider":"vault"}"#,
                "not valid for Model",
            ),
            (r#"{"kinds":[],"provider":"vault"}"#, "no credential kind"),
            (
                r#"{"kinds":["password"],"provider":"vault","version":1000000001}"#,
                "newer than this build",
            ),
            (
                r#"{"kinds":["password"],"provider":"vault","version":"three"}"#,
                "invalid version",
            ),
        ];
        for (raw, expected) in cases {
            let parsed = parse_secret_ref(Some(raw));
            assert!(
                matches!(parsed, SecretRef::Damaged(_)),
                "{raw} should be damaged, got {parsed:?}"
            );
            let profile = Profile {
                id: "p-1".into(),
                provider_instance_id: None,
                provider: "local".into(),
                endpoint: "http://127.0.0.1:11434/v1".into(),
                model_id: "llama3".into(),
                temperature: None,
                reasoning_effort: None,
                max_output_tokens: 64,
                timeout_ms: 1000,
                streaming: false,
                enabled: true,
                secret: parsed,
            };
            assert!(profile.secret_key().is_none());
            assert!(
                profile
                    .secret_problem()
                    .is_some_and(|reason| reason.contains(expected)),
                "expected a reason containing {expected:?}, got {:?}",
                profile.secret_problem()
            );
        }
    }

    #[test]
    fn the_public_half_has_no_reference_and_no_key() {
        let profile = Profile {
            id: "p-1".into(),
            provider_instance_id: None,
            provider: "openai-compatible".into(),
            endpoint: "https://api.example.com/v1".into(),
            model_id: "gpt".into(),
            temperature: Some(0.2),
            reasoning_effort: None,
            max_output_tokens: 512,
            timeout_ms: 30_000,
            streaming: true,
            enabled: true,
            secret: SecretRef::Key {
                provider: "vault".into(),
                version: 2,
                profile_id: None,
            },
        };
        let public = profile.public();
        assert!(public.has_key);
        let json = serde_json::to_string(&public).expect("serialise");
        assert!(
            !json.contains("model:"),
            "the reference must not travel: {json}"
        );
        assert!(
            !json.contains("secret"),
            "no secret field may exist: {json}"
        );
    }
}
