//! Parsing `credential_ref` / `secret_ref` values.
//!
//! This is the Rust half of the contract exercised by
//! `packages/frontend/src/service/credential-ref-vectors.json`. The backend has two
//! historical parsers (import and model profile); both now call this one so a
//! reference cannot be "known but unavailable" in one path and "absent" in another.
//!
//! The distinctions are the point:
//!
//! - absent: the column is empty; nothing is stored;
//! - unknown provider: no build wrote this id;
//! - unavailable provider: the id is real, but this binary did not compile it;
//! - unsupported format/version: a newer build wrote the row;
//! - malformed/empty/kinds: damage, never absence.

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const MAX_SUPPORTED_VERSION: u64 = 1_000_000_000;
pub const LEGACY_REF_FORMAT_VERSION: u64 = 1;
pub const CURRENT_REF_FORMAT_VERSION: u64 = 2;

pub const CREDENTIAL_PROVIDER_IDS: [&str; 4] = [
    "vault",
    "system-keychain",
    "windows-credential-manager",
    "secret-service",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum CredentialResourceType {
    Host,
    SshKey,
    Model,
}

impl CredentialResourceType {
    pub fn as_str(self) -> &'static str {
        match self {
            CredentialResourceType::Host => "host",
            CredentialResourceType::SshKey => "ssh-key",
            CredentialResourceType::Model => "model",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "host" => CredentialResourceType::Host,
            "ssh-key" => CredentialResourceType::SshKey,
            "model" => CredentialResourceType::Model,
            _ => return None,
        })
    }

    fn allowed_kinds(self) -> &'static [&'static str] {
        match self {
            CredentialResourceType::Host => &["password", "privateKey", "passphrase"],
            CredentialResourceType::SshKey => &["privateKey", "passphrase"],
            CredentialResourceType::Model => &["password"],
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CredentialRefProblem {
    UnknownProvider(String),
    ProviderUnavailable(String),
    UnsupportedFormat(u64),
    UnsupportedVersion(u64),
    Malformed(String),
    EmptyKinds,
    KindNotAllowed {
        credential_kind: String,
        resource_type: CredentialResourceType,
    },
}

impl CredentialRefProblem {
    /// A short, non-secret description for logs or a damaged-row diagnostic.
    pub fn detail(&self) -> String {
        match self {
            CredentialRefProblem::UnknownProvider(provider) => {
                format!("unknown provider {provider}")
            }
            CredentialRefProblem::ProviderUnavailable(provider) => {
                format!("provider {provider} is not included in this build")
            }
            CredentialRefProblem::UnsupportedFormat(version) => {
                format!("reference format {version} is newer than this build")
            }
            CredentialRefProblem::UnsupportedVersion(version) => {
                format!("credential generation {version} is newer than this build")
            }
            CredentialRefProblem::Malformed(detail) => detail.clone(),
            CredentialRefProblem::EmptyKinds => "the reference names no credential kind".into(),
            CredentialRefProblem::KindNotAllowed {
                credential_kind,
                resource_type,
            } => format!(
                "kind {credential_kind} is not valid for {:?}",
                resource_type
            ),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCredentialRef {
    pub kinds: Vec<String>,
    pub provider: String,
    /// `None` is the legacy unversioned key layout.
    pub version: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CredentialRefParse {
    Absent,
    Valid(ParsedCredentialRef),
    Problem(CredentialRefProblem),
}

fn malformed(detail: &str) -> CredentialRefParse {
    CredentialRefParse::Problem(CredentialRefProblem::Malformed(detail.to_string()))
}

pub fn parse(raw: Option<&str>, resource: CredentialResourceType) -> CredentialRefParse {
    let Some(raw) = raw else {
        return CredentialRefParse::Absent;
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return CredentialRefParse::Absent;
    }
    let parsed: Value = match serde_json::from_str(trimmed) {
        Ok(parsed) => parsed,
        Err(_) => return malformed("the stored reference is not valid JSON"),
    };
    let Some(record) = parsed.as_object() else {
        return malformed("the stored reference is not an object");
    };

    let format_version = match record.get("formatVersion") {
        None | Some(Value::Null) => LEGACY_REF_FORMAT_VERSION,
        Some(Value::Number(number)) => match number.as_u64() {
            Some(version) if version >= 1 => version,
            _ => return malformed("the stored reference has an invalid formatVersion"),
        },
        Some(_) => return malformed("the stored reference has an invalid formatVersion"),
    };
    if format_version > CURRENT_REF_FORMAT_VERSION {
        return CredentialRefParse::Problem(CredentialRefProblem::UnsupportedFormat(
            format_version,
        ));
    }

    let Some(provider) = record.get("provider").and_then(Value::as_str) else {
        return malformed("the stored reference names no provider");
    };
    if provider.is_empty() {
        return malformed("the stored reference names no provider");
    }
    if !CREDENTIAL_PROVIDER_IDS.contains(&provider) {
        return CredentialRefParse::Problem(CredentialRefProblem::UnknownProvider(
            provider.to_string(),
        ));
    }
    if provider != "vault" {
        // The id is real, but no adapter for it exists in this binary. Do not
        // validate fields a future format may have added.
        return CredentialRefParse::Problem(CredentialRefProblem::ProviderUnavailable(
            provider.to_string(),
        ));
    }
    if format_version != LEGACY_REF_FORMAT_VERSION {
        return CredentialRefParse::Problem(CredentialRefProblem::UnsupportedFormat(
            format_version,
        ));
    }

    let Some(kinds_value) = record.get("kinds").and_then(Value::as_array) else {
        return malformed("the stored reference has no kinds list");
    };
    let mut kinds: Vec<String> = Vec::new();
    for kind in kinds_value {
        let Some(kind) = kind.as_str() else {
            return malformed("the stored reference names an unknown kind");
        };
        if !["password", "privateKey", "passphrase"].contains(&kind) {
            return malformed("the stored reference names an unknown kind");
        }
        if !resource.allowed_kinds().contains(&kind) {
            return CredentialRefParse::Problem(CredentialRefProblem::KindNotAllowed {
                credential_kind: kind.to_string(),
                resource_type: resource,
            });
        }
        if !kinds.iter().any(|existing| existing == kind) {
            kinds.push(kind.to_string());
        }
    }
    if kinds.is_empty() {
        return CredentialRefParse::Problem(CredentialRefProblem::EmptyKinds);
    }

    let version = match record.get("version") {
        None | Some(Value::Null) => None,
        Some(Value::Number(number)) => match number.as_u64() {
            Some(version) if version <= MAX_SUPPORTED_VERSION => Some(version),
            Some(version) => {
                return CredentialRefParse::Problem(CredentialRefProblem::UnsupportedVersion(
                    version,
                ))
            }
            None => return malformed("the stored reference has an invalid version"),
        },
        Some(_) => return malformed("the stored reference has an invalid version"),
    };

    CredentialRefParse::Valid(ParsedCredentialRef {
        kinds,
        provider: provider.to_string(),
        version,
    })
}

impl ParsedCredentialRef {
    /// Canonical JSON containing only validated fields.
    pub fn canonical_json(&self) -> String {
        let mut object = serde_json::Map::new();
        object.insert(
            "kinds".into(),
            Value::Array(self.kinds.iter().cloned().map(Value::String).collect()),
        );
        object.insert("provider".into(), Value::String(self.provider.clone()));
        if let Some(version) = self.version {
            object.insert("version".into(), Value::Number(version.into()));
        }
        Value::Object(object).to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn problem(raw: &str, resource: CredentialResourceType) -> CredentialRefProblem {
        match parse(Some(raw), resource) {
            CredentialRefParse::Problem(problem) => problem,
            other => panic!("expected a problem, got {other:?}"),
        }
    }

    #[test]
    fn the_shared_frontend_vectors_have_the_same_state() {
        let vectors: Value = serde_json::from_str(include_str!(
            "../../packages/frontend/src/service/credential-ref-vectors.json"
        ))
        .expect("fixture JSON");
        for vector in vectors.as_array().expect("fixture array") {
            let name = vector["name"].as_str().unwrap_or("unnamed");
            let raw = vector["raw"].as_str();
            let resource = match vector["resource"].as_str() {
                Some("host") => CredentialResourceType::Host,
                Some("ssh-key") => CredentialResourceType::SshKey,
                Some("model") => CredentialResourceType::Model,
                other => panic!("{name}: unknown resource {other:?}"),
            };
            let parsed = parse(raw, resource);
            let expected = vector["state"].as_str().expect("state");
            match (expected, &parsed) {
                ("absent", CredentialRefParse::Absent) => {}
                ("valid", CredentialRefParse::Valid(reference)) => {
                    let kinds: Vec<&str> = vector["kinds"]
                        .as_array()
                        .expect("kinds")
                        .iter()
                        .filter_map(Value::as_str)
                        .collect();
                    assert_eq!(reference.kinds, kinds, "{name}");
                    assert_eq!(reference.version, vector["version"].as_u64(), "{name}");
                }
                (
                    "unknown-provider",
                    CredentialRefParse::Problem(CredentialRefProblem::UnknownProvider(_)),
                ) => {}
                (
                    "provider-unavailable",
                    CredentialRefParse::Problem(CredentialRefProblem::ProviderUnavailable(_)),
                ) => {}
                (
                    "unsupported-format",
                    CredentialRefParse::Problem(CredentialRefProblem::UnsupportedFormat(_)),
                ) => {}
                (
                    "unsupported-version",
                    CredentialRefParse::Problem(CredentialRefProblem::UnsupportedVersion(_)),
                ) => {}
                ("malformed", CredentialRefParse::Problem(CredentialRefProblem::Malformed(_))) => {}
                ("empty-kinds", CredentialRefParse::Problem(CredentialRefProblem::EmptyKinds)) => {}
                (
                    "kind-not-allowed",
                    CredentialRefParse::Problem(CredentialRefProblem::KindNotAllowed { .. }),
                ) => {}
                other => panic!("{name}: expected {expected}, got {other:?}"),
            }
        }
    }

    #[test]
    fn canonical_json_removes_unvalidated_fields_and_duplicates() {
        let CredentialRefParse::Valid(parsed) = parse(
            Some(
                r#"{"formatVersion":1,"kinds":["password","password"],"provider":"vault","note":"drop me","version":2}"#,
            ),
            CredentialResourceType::Host,
        ) else {
            panic!("expected valid");
        };
        let canonical = parsed.canonical_json();
        assert_eq!(
            canonical,
            r#"{"kinds":["password"],"provider":"vault","version":2}"#
        );
        assert!(!canonical.contains("note"));
    }

    #[test]
    fn future_and_unavailable_refs_never_become_valid() {
        assert_eq!(
            problem(
                r#"{"formatVersion":2,"kinds":["privateKey"],"provider":"system-keychain"}"#,
                CredentialResourceType::SshKey,
            ),
            CredentialRefProblem::ProviderUnavailable("system-keychain".into())
        );
        assert_eq!(
            problem(
                r#"{"formatVersion":99,"kinds":["password"],"provider":"vault"}"#,
                CredentialResourceType::Host,
            ),
            CredentialRefProblem::UnsupportedFormat(99)
        );
    }
}
