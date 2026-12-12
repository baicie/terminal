//! Built-in provider presets.
//!
//! A preset is a static template: protocol, default endpoint, the authentication
//! methods the provider accepts, and how much the app trusts the template. It holds
//! no credentials and no user endpoint. P0 deliberately has a single protocol —
//! OpenAI Chat Completions — and only the `none` and `api-key` authentication
//! methods. Other protocols are not represented here, so no caller can accidentally
//! route a provider through an adapter that does not exist.

// The registry is compiled data used by the provider/UI layers. `list` and the
// legacy resolver are part of the public P0 contract even where the first runtime
// path only needs `get`.
#![allow(dead_code)]

use serde::{Deserialize, Serialize};

/// The wire protocol a provider instance speaks.
///
/// P0 has exactly one variant. The design reserves OpenAI Responses and Anthropic
/// Messages for later slices; adding them requires a real adapter and tests, not a
/// new enum value on its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ApiProtocol {
    #[serde(rename = "openai-chat-completions")]
    OpenAiChatCompletions,
}

impl ApiProtocol {
    pub const fn as_str(self) -> &'static str {
        match self {
            ApiProtocol::OpenAiChatCompletions => "openai-chat-completions",
        }
    }

    /// Parse the stored protocol value. Only the protocol this build implements is
    /// accepted; an unknown value is an unsupported protocol, never a fallback.
    pub fn parse(value: &str) -> Option<Self> {
        let normalized = value.trim().to_ascii_lowercase().replace('_', "-");
        match normalized.as_str() {
            "openai-chat-completions" => Some(ApiProtocol::OpenAiChatCompletions),
            _ => None,
        }
    }
}

impl std::fmt::Display for ApiProtocol {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.as_str())
    }
}

/// How a provider instance authenticates.
///
/// P0 implements only these two methods. Bearer tokens and OAuth have different
/// lifecycle and storage rules and must not be approximated as API keys.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum AuthMethod {
    #[serde(rename = "none")]
    None,
    #[serde(rename = "api-key")]
    ApiKey,
}

impl AuthMethod {
    pub const fn as_str(self) -> &'static str {
        match self {
            AuthMethod::None => "none",
            AuthMethod::ApiKey => "api-key",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        let normalized = value.trim().to_ascii_lowercase().replace('_', "-");
        match normalized.as_str() {
            "none" => Some(AuthMethod::None),
            "api-key" | "apikey" => Some(AuthMethod::ApiKey),
            _ => None,
        }
    }
}

impl std::fmt::Display for AuthMethod {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.as_str())
    }
}

/// How much the app trusts a preset's defaults.
///
/// Official presets come from the vendor. `Local` describes loopback model servers.
/// `Custom` is the user-provided OpenAI-compatible template, where the endpoint and
/// model are assumed to be under the user's control.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PresetTrustLevel {
    Official,
    Local,
    Custom,
}

/// A provider template. All strings are static because the registry is compiled in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderPreset {
    pub id: &'static str,
    pub display_name: &'static str,
    pub publisher: &'static str,
    pub protocol: ApiProtocol,
    pub default_base_url: &'static str,
    pub auth_methods: &'static [AuthMethod],
    pub trust_level: PresetTrustLevel,
}

/// Every preset this build ships. The order is the order the settings UI may show.
pub static PRESETS: &[ProviderPreset] = &[
    ProviderPreset {
        id: "openai",
        display_name: "OpenAI",
        publisher: "OpenAI",
        protocol: ApiProtocol::OpenAiChatCompletions,
        default_base_url: "https://api.openai.com/v1",
        auth_methods: &[AuthMethod::ApiKey],
        trust_level: PresetTrustLevel::Official,
    },
    ProviderPreset {
        id: "deepseek",
        display_name: "DeepSeek",
        publisher: "DeepSeek",
        protocol: ApiProtocol::OpenAiChatCompletions,
        default_base_url: "https://api.deepseek.com/v1",
        auth_methods: &[AuthMethod::ApiKey],
        trust_level: PresetTrustLevel::Official,
    },
    ProviderPreset {
        id: "custom-openai-compatible",
        display_name: "Custom OpenAI-compatible",
        publisher: "Custom",
        protocol: ApiProtocol::OpenAiChatCompletions,
        // No default: the user must enter the endpoint they intend to use.
        default_base_url: "",
        auth_methods: &[AuthMethod::ApiKey, AuthMethod::None],
        trust_level: PresetTrustLevel::Custom,
    },
    ProviderPreset {
        id: "local-openai-compatible",
        display_name: "Local OpenAI-compatible",
        publisher: "Local",
        protocol: ApiProtocol::OpenAiChatCompletions,
        default_base_url: "http://127.0.0.1:11434/v1",
        auth_methods: &[AuthMethod::None, AuthMethod::ApiKey],
        trust_level: PresetTrustLevel::Local,
    },
];

/// Every preset, in registry order.
pub fn list() -> &'static [ProviderPreset] {
    PRESETS
}

/// Find a preset by its stable id.
pub fn get(id: &str) -> Option<&'static ProviderPreset> {
    let id = id.trim();
    PRESETS
        .iter()
        .find(|preset| preset.id.eq_ignore_ascii_case(id))
}

/// Map a legacy `ai_model_profiles.provider` value onto a built-in preset.
///
/// `openai-compatible` was the old name for the OpenAI protocol. `local` is the
/// loopback template. Unknown providers map to the custom OpenAI-compatible preset,
/// which is the migration rule in the design. Anthropic is intentionally not mapped:
/// P0 has no Anthropic adapter, and rewriting it to OpenAI would silently send
/// requests in the wrong protocol. The caller can report that instance as
/// unsupported instead.
pub fn resolve_for_legacy_provider(provider: &str) -> Option<&'static ProviderPreset> {
    let normalized = provider.trim().to_ascii_lowercase().replace('_', "-");
    if normalized.is_empty() {
        return None;
    }
    match normalized.as_str() {
        "openai" | "openai-compatible" => get("openai"),
        "deepseek" => get("deepseek"),
        "local" | "local-openai-compatible" | "ollama" | "lmstudio" | "lm-studio" => {
            get("local-openai-compatible")
        }
        "custom" | "custom-openai-compatible" => get("custom-openai-compatible"),
        "anthropic" | "anthropic-messages" | "openai-responses" => None,
        _ => get("custom-openai-compatible"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_registry_contains_the_p0_presets() {
        for id in [
            "openai",
            "deepseek",
            "custom-openai-compatible",
            "local-openai-compatible",
        ] {
            let preset = get(id).unwrap_or_else(|| panic!("missing preset {id}"));
            assert_eq!(preset.id, id);
            assert!(!preset.display_name.is_empty());
            assert!(!preset.publisher.is_empty());
            assert_eq!(preset.protocol, ApiProtocol::OpenAiChatCompletions, "{id}");
            assert!(!preset.auth_methods.is_empty(), "{id}");
        }
    }

    #[test]
    fn an_unknown_preset_is_not_invented() {
        assert!(get("does-not-exist").is_none());
        assert!(get("").is_none());
    }

    #[test]
    fn preset_ids_are_unique_and_only_use_supported_protocols_and_methods() {
        let mut seen = std::collections::HashSet::new();
        for preset in list() {
            assert!(seen.insert(preset.id), "duplicate preset id {}", preset.id);
            assert!(ApiProtocol::parse(preset.protocol.as_str()).is_some());
            for method in preset.auth_methods {
                assert!(
                    AuthMethod::parse(method.as_str()).is_some(),
                    "unsupported auth method in {}",
                    preset.id
                );
            }
        }
    }

    #[test]
    fn legacy_providers_map_to_the_documented_presets() {
        assert_eq!(
            resolve_for_legacy_provider("openai-compatible").map(|preset| preset.id),
            Some("openai")
        );
        assert_eq!(
            resolve_for_legacy_provider("local").map(|preset| preset.id),
            Some("local-openai-compatible")
        );
        assert_eq!(
            resolve_for_legacy_provider("ollama").map(|preset| preset.id),
            Some("local-openai-compatible")
        );
        assert_eq!(
            resolve_for_legacy_provider("unknown-provider").map(|preset| preset.id),
            Some("custom-openai-compatible")
        );
        assert!(resolve_for_legacy_provider("").is_none());
    }

    #[test]
    fn protocols_this_build_does_not_implement_are_not_mapped_to_openai() {
        assert!(resolve_for_legacy_provider("anthropic").is_none());
        assert!(resolve_for_legacy_provider("anthropic-messages").is_none());
        assert!(resolve_for_legacy_provider("openai-responses").is_none());
    }

    #[test]
    fn preset_dtos_are_camel_case() {
        let json = serde_json::to_string(get("openai").expect("openai preset")).expect("json");
        assert!(json.contains("\"displayName\""));
        assert!(json.contains("\"defaultBaseUrl\""));
        assert!(json.contains("\"authMethods\""));
        assert!(json.contains("\"trustLevel\""));
        assert!(!json.contains("display_name"));
    }
}
