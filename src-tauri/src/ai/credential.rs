//! Resolving a provider instance's `credential_ref`.
//!
//! This module does not read a secret. It answers three questions only:
//!
//! - is there no reference at all;
//! - is the reference usable, and if so what key/binding does it name;
//! - is the stored reference damaged.
//!
//! The distinction matters because "no key" and "a key this build cannot read" need
//! different UI and different failures. A damaged reference must never be silently
//! treated as absence, which would turn a broken row into an unexplained `401`.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::credential_ref::{
    parse as parse_credential_ref, CredentialRefParse, CredentialRefProblem,
    CredentialResourceType, MAX_SUPPORTED_VERSION,
};

/// The public state of an instance's credential binding.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CredentialState {
    None,
    Configured,
    Damaged,
}

/// A validated credential reference.
///
/// `provider` is `vault` or a platform system provider. `version` is `None` for the
/// legacy unversioned vault layout. System references always have a generation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidCredential {
    pub provider: String,
    pub version: Option<u64>,
    pub profile_id: Option<String>,
    pub kinds: Vec<String>,
}

/// The fields a system-provider read needs, borrowed from a validated reference.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SystemCredentialBinding<'a> {
    pub provider: &'a str,
    pub version: u64,
    pub profile_id: Option<&'a str>,
}

impl ValidCredential {
    pub fn is_vault(&self) -> bool {
        self.provider == "vault"
    }

    #[cfg(test)]
    pub fn is_system(&self) -> bool {
        !self.is_vault()
    }

    /// The vault key this reference names, or `None` when it names a system provider.
    ///
    /// Legacy vault references have no version segment. Version `0` is the in-memory
    /// spelling of that legacy layout, so it also omits the segment.
    pub fn vault_key(&self, owner_id: &str) -> Option<String> {
        if !self.is_vault() {
            return None;
        }
        Some(match self.version {
            None | Some(0) => format!("model:{owner_id}:password"),
            Some(version) => format!("model:{owner_id}:{version}:password"),
        })
    }

    /// The provider/generation/profile binding a system-provider read needs.
    pub fn system_binding(&self) -> Option<SystemCredentialBinding<'_>> {
        if self.is_vault() {
            return None;
        }
        let version = self.version?;
        Some(SystemCredentialBinding {
            provider: &self.provider,
            version,
            profile_id: self.profile_id.as_deref(),
        })
    }
}

/// What a stored `credential_ref` means.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CredentialBinding {
    Absent,
    Valid(ValidCredential),
    Damaged { detail: String },
}

impl CredentialBinding {
    /// Parse a stored reference with the shared model-resource rules.
    pub fn parse(raw: Option<&str>) -> Self {
        match parse_credential_ref(raw, CredentialResourceType::Model) {
            CredentialRefParse::Absent => CredentialBinding::Absent,
            CredentialRefParse::Valid(reference) => {
                CredentialBinding::Valid(ValidCredential {
                    provider: reference.provider,
                    version: reference.version,
                    // Vault references do not carry a system profile binding.
                    profile_id: None,
                    kinds: reference.kinds,
                })
            }
            CredentialRefParse::Problem(CredentialRefProblem::ProviderUnavailable(provider)) => {
                parse_system_reference(raw, &provider)
            }
            CredentialRefParse::Problem(problem) => CredentialBinding::Damaged {
                detail: problem.detail(),
            },
        }
    }

    pub fn state(&self) -> CredentialState {
        match self {
            CredentialBinding::Absent => CredentialState::None,
            CredentialBinding::Valid(_) => CredentialState::Configured,
            CredentialBinding::Damaged { .. } => CredentialState::Damaged,
        }
    }

    pub fn has_credential(&self) -> bool {
        matches!(self, CredentialBinding::Valid(_))
    }

    pub fn valid(&self) -> Option<&ValidCredential> {
        match self {
            CredentialBinding::Valid(valid) => Some(valid),
            CredentialBinding::Absent | CredentialBinding::Damaged { .. } => None,
        }
    }

    /// A non-secret diagnostic for a damaged reference.
    pub fn damaged_detail(&self) -> Option<&str> {
        match self {
            CredentialBinding::Damaged { detail } => Some(detail),
            CredentialBinding::Absent | CredentialBinding::Valid(_) => None,
        }
    }

    /// The vault key, when this is a valid vault reference.
    pub fn vault_key(&self, owner_id: &str) -> Option<String> {
        self.valid().and_then(|valid| valid.vault_key(owner_id))
    }

    /// The system-provider binding, when this is a valid system reference.
    pub fn system_binding(&self) -> Option<SystemCredentialBinding<'_>> {
        self.valid().and_then(|valid| valid.system_binding())
    }
}

/// The shared parser stops at `provider-unavailable` because the renderer cannot
/// read OS secrets. The Rust side can, so validate the system-reference shape here
/// and retain its provider, generation, and local-profile binding.
fn parse_system_reference(raw: Option<&str>, provider: &str) -> CredentialBinding {
    let Some(raw) = raw else {
        return damaged("the system credential reference is missing");
    };
    let value: Value = match serde_json::from_str(raw) {
        Ok(value) => value,
        Err(_) => return damaged("the system credential reference is not valid JSON"),
    };
    let Some(record) = value.as_object() else {
        return damaged("the system credential reference is not an object");
    };
    if record.get("formatVersion").and_then(Value::as_u64) != Some(2) {
        return damaged("the system credential reference is not format version 2");
    }
    if record.get("provider").and_then(Value::as_str) != Some(provider) {
        return damaged("the system credential reference changed provider");
    }
    let Some(version) = record.get("version").and_then(Value::as_u64) else {
        return damaged("the system credential reference has no generation");
    };
    if version > MAX_SUPPORTED_VERSION {
        return damaged("the system credential generation is newer than this build");
    }
    let Some(kinds_value) = record.get("kinds").and_then(Value::as_array) else {
        return damaged("the system credential reference has no kinds list");
    };
    let mut kinds = Vec::new();
    for kind in kinds_value {
        let Some(kind) = kind.as_str() else {
            return damaged("the system credential reference names an unknown kind");
        };
        // Model credentials use the legacy `password` kind. A model reference that
        // names a private key or an arbitrary future kind is damage, not a key.
        if kind != "password" {
            return damaged("the system credential reference names a non-model kind");
        }
        if !kinds.iter().any(|existing| existing == kind) {
            kinds.push(kind.to_string());
        }
    }
    if kinds.is_empty() {
        return damaged("the system credential reference names no credential kind");
    }
    let profile_id = match record.get("profileId") {
        None | Some(Value::Null) => None,
        Some(Value::String(profile_id)) => Some(profile_id.clone()),
        Some(_) => return damaged("the system credential reference has an invalid profileId"),
    };

    CredentialBinding::Valid(ValidCredential {
        provider: provider.to_string(),
        version: Some(version),
        profile_id,
        kinds,
    })
}

fn damaged(detail: &str) -> CredentialBinding {
    CredentialBinding::Damaged {
        detail: detail.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid(binding: &CredentialBinding) -> &ValidCredential {
        binding.valid().expect("expected a valid credential")
    }

    #[test]
    fn absent_references_are_not_damaged() {
        for raw in [None, Some(""), Some("   ")] {
            assert_eq!(CredentialBinding::parse(raw), CredentialBinding::Absent);
            assert_eq!(CredentialBinding::parse(raw).state(), CredentialState::None);
            assert!(!CredentialBinding::parse(raw).has_credential());
        }
    }

    #[test]
    fn legacy_vault_references_use_the_unversioned_key_layout() {
        let binding = CredentialBinding::parse(Some(
            r#"{"formatVersion":1,"kinds":["password"],"provider":"vault"}"#,
        ));
        let credential = valid(&binding);
        assert!(credential.is_vault());
        assert_eq!(credential.version, None);
        assert_eq!(
            credential.vault_key("profile-1").as_deref(),
            Some("model:profile-1:password")
        );
        assert_eq!(binding.state(), CredentialState::Configured);
        assert!(binding.has_credential());
    }

    #[test]
    fn versioned_vault_references_keep_the_generation() {
        let binding = CredentialBinding::parse(Some(
            r#"{"formatVersion":1,"kinds":["password"],"provider":"vault","version":3}"#,
        ));
        let credential = valid(&binding);
        assert_eq!(credential.version, Some(3));
        assert_eq!(
            credential.vault_key("profile-1").as_deref(),
            Some("model:profile-1:3:password")
        );
        assert_eq!(
            binding.vault_key("profile-1").as_deref(),
            Some("model:profile-1:3:password")
        );
        assert!(binding.system_binding().is_none());
    }

    #[test]
    fn system_references_keep_provider_generation_and_profile_binding() {
        let binding = CredentialBinding::parse(Some(
            r#"{"formatVersion":2,"provider":"system-keychain","profileId":"b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10","version":3,"kinds":["password"]}"#,
        ));
        let credential = valid(&binding);
        assert!(credential.is_system());
        assert_eq!(credential.provider, "system-keychain");
        assert_eq!(credential.version, Some(3));
        assert_eq!(
            credential.profile_id.as_deref(),
            Some("b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10")
        );
        assert!(credential.vault_key("profile-1").is_none());
        let system = binding.system_binding().expect("system binding");
        assert_eq!(system.provider, "system-keychain");
        assert_eq!(system.version, 3);
        assert_eq!(
            system.profile_id,
            Some("b3a1a4c2-2f83-4f6e-9d5c-1e6c2a7b9f10")
        );
    }

    #[test]
    fn a_system_reference_without_a_profile_id_is_still_valid() {
        let binding = CredentialBinding::parse(Some(
            r#"{"formatVersion":2,"provider":"windows-credential-manager","version":1,"kinds":["password"]}"#,
        ));
        let system = binding.system_binding().expect("system binding");
        assert_eq!(system.provider, "windows-credential-manager");
        assert_eq!(system.profile_id, None);
    }

    #[test]
    fn damaged_references_are_reported_rather_than_read_as_absence() {
        let cases = [
            ("not json", "not valid JSON"),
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
                r#"{"formatVersion":2,"provider":"system-keychain","version":3,"kinds":["privateKey"]}"#,
                "non-model kind",
            ),
            (
                r#"{"formatVersion":2,"provider":"system-keychain","version":3,"kinds":["password"],"profileId":42}"#,
                "invalid profileId",
            ),
        ];
        for (raw, expected) in cases {
            let binding = CredentialBinding::parse(Some(raw));
            assert_eq!(
                binding.state(),
                CredentialState::Damaged,
                "{raw} should be damaged"
            );
            assert!(!binding.has_credential());
            let detail = binding.damaged_detail().expect("damaged detail");
            assert!(
                detail.contains(expected),
                "expected {expected:?} in {detail:?}"
            );
            assert!(!detail.contains("sk-"));
        }
    }

    #[test]
    fn credential_states_serialize_to_the_public_names() {
        for (state, expected) in [
            (CredentialState::None, "\"none\""),
            (CredentialState::Configured, "\"configured\""),
            (CredentialState::Damaged, "\"damaged\""),
        ] {
            assert_eq!(serde_json::to_string(&state).expect("json"), expected);
        }
    }
}
