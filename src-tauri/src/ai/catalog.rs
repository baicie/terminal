//! Model capabilities and the P0 capability merge policy.
//!
//! Capabilities are not permissions. They only decide which UI hints are shown and
//! which request parameters are allowed to reach the adapter. A catalog entry does
//! not prove the provider is reachable or that the account may call the model.
//!
//! The merge order is strict:
//!
//! 1. preset defaults are the base;
//! 2. catalog values describe the concrete model;
//! 3. user overrides may narrow or supplement the catalog;
//! 4. adapter/preset hard limits may deny a capability or cap a limit.
//!
//! `maxContextTokens` is a limit, so a user override may only lower it. The catalog
//! replaces the preset default because it describes the concrete model; a preset
//! hard limit is the final ceiling. Boolean capabilities use the stronger layer, but
//! a hard limit can always force one off. The winning layer is recorded in
//! [`CapabilitySources`] so callers can persist provenance with the catalog row.

// P0 freezes the catalog/capability surface before the first UI consumes every
// field. The runtime uses the profile and provider paths; these types are kept
// public for the settings page and the P1 adapter work.
#![allow(dead_code)]

use serde::{Deserialize, Serialize};

/// Reasoning effort values understood by the P0 contract.
///
/// P0 does not send this to a provider yet; the enum is part of the catalog schema so
/// profiles can store a value that a later adapter can validate.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ReasoningEffort {
    #[serde(rename = "minimal")]
    Minimal,
    #[serde(rename = "low")]
    Low,
    #[serde(rename = "medium")]
    Medium,
    #[serde(rename = "high")]
    High,
    #[serde(rename = "xhigh")]
    XHigh,
}

impl ReasoningEffort {
    pub const fn as_str(self) -> &'static str {
        match self {
            ReasoningEffort::Minimal => "minimal",
            ReasoningEffort::Low => "low",
            ReasoningEffort::Medium => "medium",
            ReasoningEffort::High => "high",
            ReasoningEffort::XHigh => "xhigh",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "minimal" => Some(ReasoningEffort::Minimal),
            "low" => Some(ReasoningEffort::Low),
            "medium" => Some(ReasoningEffort::Medium),
            "high" => Some(ReasoningEffort::High),
            "xhigh" | "x-high" | "extra-high" => Some(ReasoningEffort::XHigh),
            _ => None,
        }
    }
}

impl std::fmt::Display for ReasoningEffort {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.as_str())
    }
}

/// What a model can do.
///
/// The conservative default is text in, text out, and streaming. Every other
/// capability is off until a catalog or the user explicitly enables it. Tool
/// calling, vision, audio, and embeddings are P1/P2 features even when a model
/// claims them; the adapter still has to implement them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelCapabilities {
    pub text_input: bool,
    pub text_output: bool,
    pub streaming: bool,
    pub reasoning: bool,
    pub tool_calling: bool,
    pub structured_output: bool,
    pub vision: bool,
    pub audio: bool,
    pub embeddings: bool,
    pub max_context_tokens: Option<u32>,
}

impl Default for ModelCapabilities {
    fn default() -> Self {
        Self {
            text_input: true,
            text_output: true,
            streaming: true,
            reasoning: false,
            tool_calling: false,
            structured_output: false,
            vision: false,
            audio: false,
            embeddings: false,
            max_context_tokens: None,
        }
    }
}

/// The layer a capability value came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CapabilitySource {
    Preset,
    Catalog,
    User,
}

/// Per-capability provenance for a merge result.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilitySources {
    pub text_input: CapabilitySource,
    pub text_output: CapabilitySource,
    pub streaming: CapabilitySource,
    pub reasoning: CapabilitySource,
    pub tool_calling: CapabilitySource,
    pub structured_output: CapabilitySource,
    pub vision: CapabilitySource,
    pub audio: CapabilitySource,
    pub embeddings: CapabilitySource,
    pub max_context_tokens: CapabilitySource,
}

impl Default for CapabilitySources {
    fn default() -> Self {
        Self {
            text_input: CapabilitySource::Preset,
            text_output: CapabilitySource::Preset,
            streaming: CapabilitySource::Preset,
            reasoning: CapabilitySource::Preset,
            tool_calling: CapabilitySource::Preset,
            structured_output: CapabilitySource::Preset,
            vision: CapabilitySource::Preset,
            audio: CapabilitySource::Preset,
            embeddings: CapabilitySource::Preset,
            max_context_tokens: CapabilitySource::Preset,
        }
    }
}

/// One resolved capability value and where it came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityValue<T> {
    pub value: T,
    pub source: CapabilitySource,
}

/// Hard restrictions applied after all capability layers.
///
/// These are the adapter/preset limits: a denied capability cannot be re-enabled by
/// the catalog or the user, and `max_context_tokens` is the final ceiling. Defaults
/// deny nothing.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CapabilityHardLimits {
    pub deny_text_input: bool,
    pub deny_text_output: bool,
    pub deny_streaming: bool,
    pub deny_reasoning: bool,
    pub deny_tool_calling: bool,
    pub deny_structured_output: bool,
    pub deny_vision: bool,
    pub deny_audio: bool,
    pub deny_embeddings: bool,
    pub max_context_tokens: Option<u32>,
}

/// The merged capabilities plus the source of each value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapabilityResolution {
    pub capabilities: ModelCapabilities,
    pub sources: CapabilitySources,
}

impl CapabilityResolution {
    pub fn capabilities(&self) -> &ModelCapabilities {
        &self.capabilities
    }

    pub fn into_capabilities(self) -> ModelCapabilities {
        self.capabilities
    }
}

impl std::ops::Deref for CapabilityResolution {
    type Target = ModelCapabilities;

    fn deref(&self) -> &Self::Target {
        &self.capabilities
    }
}

/// Merge preset, catalog, and user capability layers.
///
/// This is the P0 entry point. `user` is a complete override snapshot; fields the
/// user did not change should be copied from the catalog (or preset) by the caller,
/// so an absent field cannot accidentally create a new capability.
pub fn merge_capabilities(
    preset_defaults: &ModelCapabilities,
    catalog: Option<&ModelCapabilities>,
    user: Option<&ModelCapabilities>,
) -> CapabilityResolution {
    merge_capabilities_with_limits(preset_defaults, None, catalog, user)
}

/// Merge all capability layers, including the adapter/preset hard limits.
pub fn merge_capabilities_with_limits(
    preset_defaults: &ModelCapabilities,
    hard_limits: Option<&CapabilityHardLimits>,
    catalog: Option<&ModelCapabilities>,
    user: Option<&ModelCapabilities>,
) -> CapabilityResolution {
    macro_rules! merge_boolean {
        ($field:ident, $deny:ident) => {{
            let (mut value, mut source) = (preset_defaults.$field, CapabilitySource::Preset);
            if let Some(catalog) = catalog {
                value = catalog.$field;
                source = CapabilitySource::Catalog;
            }
            if let Some(user) = user {
                value = user.$field;
                source = CapabilitySource::User;
            }
            if let Some(limits) = hard_limits {
                if limits.$deny {
                    value = false;
                    source = CapabilitySource::Preset;
                }
            }
            (value, source)
        }};
    }

    let (text_input, text_input_source) = merge_boolean!(text_input, deny_text_input);
    let (text_output, text_output_source) = merge_boolean!(text_output, deny_text_output);
    let (streaming, streaming_source) = merge_boolean!(streaming, deny_streaming);
    let (reasoning, reasoning_source) = merge_boolean!(reasoning, deny_reasoning);
    let (tool_calling, tool_calling_source) = merge_boolean!(tool_calling, deny_tool_calling);
    let (structured_output, structured_output_source) =
        merge_boolean!(structured_output, deny_structured_output);
    let (vision, vision_source) = merge_boolean!(vision, deny_vision);
    let (audio, audio_source) = merge_boolean!(audio, deny_audio);
    let (embeddings, embeddings_source) = merge_boolean!(embeddings, deny_embeddings);

    let (max_context_tokens, max_context_tokens_source) = merge_max_context_tokens(
        preset_defaults.max_context_tokens,
        hard_limits.and_then(|limits| limits.max_context_tokens),
        catalog.and_then(|catalog| catalog.max_context_tokens),
        user.and_then(|user| user.max_context_tokens),
    );

    CapabilityResolution {
        capabilities: ModelCapabilities {
            text_input,
            text_output,
            streaming,
            reasoning,
            tool_calling,
            structured_output,
            vision,
            audio,
            embeddings,
            max_context_tokens,
        },
        sources: CapabilitySources {
            text_input: text_input_source,
            text_output: text_output_source,
            streaming: streaming_source,
            reasoning: reasoning_source,
            tool_calling: tool_calling_source,
            structured_output: structured_output_source,
            vision: vision_source,
            audio: audio_source,
            embeddings: embeddings_source,
            max_context_tokens: max_context_tokens_source,
        },
    }
}

/// `maxContextTokens` only ever narrows after the concrete model value is known.
///
/// The catalog replaces the preset default because it is the more specific model
/// fact. The user may lower that bound but never raise it. The later layer wins on a
/// tie so the recorded source names the strongest bound that produced the value:
/// hard limit > user > catalog > preset default.
fn merge_max_context_tokens(
    preset_default: Option<u32>,
    hard_limit: Option<u32>,
    catalog: Option<u32>,
    user: Option<u32>,
) -> (Option<u32>, CapabilitySource) {
    let (mut value, mut source) = match catalog {
        Some(catalog) => (Some(catalog), CapabilitySource::Catalog),
        None => (preset_default, CapabilitySource::Preset),
    };
    if let Some(user) = user {
        if value.is_none_or(|current| user <= current) {
            value = Some(user);
            source = CapabilitySource::User;
        }
    }
    if let Some(hard_limit) = hard_limit {
        if value.is_none_or(|current| hard_limit <= current) {
            value = Some(hard_limit);
            source = CapabilitySource::Preset;
        }
    }

    (value, source)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_reasoning() -> ModelCapabilities {
        ModelCapabilities {
            reasoning: true,
            ..ModelCapabilities::default()
        }
    }

    #[test]
    fn the_default_enables_only_text_and_streaming() {
        let capabilities = ModelCapabilities::default();
        assert!(capabilities.text_input);
        assert!(capabilities.text_output);
        assert!(capabilities.streaming);
        for disabled in [
            capabilities.reasoning,
            capabilities.tool_calling,
            capabilities.structured_output,
            capabilities.vision,
            capabilities.audio,
            capabilities.embeddings,
        ] {
            assert!(!disabled);
        }
        assert_eq!(capabilities.max_context_tokens, None);
    }

    #[test]
    fn catalog_values_override_preset_defaults_and_user_values_override_catalog() {
        let preset = ModelCapabilities::default();
        let catalog = ModelCapabilities {
            vision: true,
            ..with_reasoning()
        };

        let from_catalog = merge_capabilities(&preset, Some(&catalog), None);
        assert!(from_catalog.reasoning);
        assert_eq!(from_catalog.sources.reasoning, CapabilitySource::Catalog);
        assert!(from_catalog.vision);

        let user = ModelCapabilities {
            reasoning: true,
            tool_calling: true,
            ..Default::default()
        };

        let merged = merge_capabilities(&preset, Some(&catalog), Some(&user));
        assert!(merged.reasoning);
        assert_eq!(merged.sources.reasoning, CapabilitySource::User);
        assert!(!merged.vision, "a full user snapshot narrows what it omits");
        assert!(merged.tool_calling);
        assert_eq!(merged.sources.tool_calling, CapabilitySource::User);
    }

    #[test]
    fn a_user_cannot_raise_the_context_limit_but_catalog_can_replace_the_default() {
        let preset = ModelCapabilities {
            max_context_tokens: Some(64_000),
            ..ModelCapabilities::default()
        };
        let catalog = ModelCapabilities {
            max_context_tokens: Some(32_000),
            ..ModelCapabilities::default()
        };
        let user = ModelCapabilities {
            max_context_tokens: Some(1_000_000),
            ..ModelCapabilities::default()
        };

        let merged = merge_capabilities(&preset, Some(&catalog), Some(&user));
        assert_eq!(merged.max_context_tokens, Some(32_000));
        assert_eq!(merged.sources.max_context_tokens, CapabilitySource::Catalog);

        // The catalog describes the concrete model, so it may replace a preset
        // default. A preset hard limit is what prevents widening.
        let larger_catalog = ModelCapabilities {
            max_context_tokens: Some(256_000),
            ..ModelCapabilities::default()
        };
        let merged = merge_capabilities(&preset, Some(&larger_catalog), None);
        assert_eq!(merged.max_context_tokens, Some(256_000));
        assert_eq!(merged.sources.max_context_tokens, CapabilitySource::Catalog);
    }

    #[test]
    fn a_user_may_lower_the_context_limit() {
        let preset = ModelCapabilities {
            max_context_tokens: Some(128_000),
            ..ModelCapabilities::default()
        };
        let catalog = ModelCapabilities {
            max_context_tokens: Some(64_000),
            ..ModelCapabilities::default()
        };
        let user = ModelCapabilities {
            max_context_tokens: Some(8_000),
            ..ModelCapabilities::default()
        };

        let merged = merge_capabilities(&preset, Some(&catalog), Some(&user));
        assert_eq!(merged.max_context_tokens, Some(8_000));
        assert_eq!(merged.sources.max_context_tokens, CapabilitySource::User);
    }

    #[test]
    fn hard_limits_cannot_be_relaxed_by_user_or_catalog() {
        let preset = ModelCapabilities::default();
        let catalog = ModelCapabilities {
            tool_calling: true,
            max_context_tokens: Some(128_000),
            ..ModelCapabilities::default()
        };
        let user = ModelCapabilities {
            tool_calling: true,
            max_context_tokens: Some(256_000),
            ..ModelCapabilities::default()
        };
        let limits = CapabilityHardLimits {
            deny_tool_calling: true,
            max_context_tokens: Some(32_000),
            ..CapabilityHardLimits::default()
        };

        let merged =
            merge_capabilities_with_limits(&preset, Some(&limits), Some(&catalog), Some(&user));
        assert!(!merged.tool_calling);
        assert_eq!(merged.sources.tool_calling, CapabilitySource::Preset);
        assert_eq!(merged.max_context_tokens, Some(32_000));
        assert_eq!(merged.sources.max_context_tokens, CapabilitySource::Preset);
    }

    #[test]
    fn catalog_and_capability_dtos_are_camel_case() {
        let json = serde_json::to_string(&ModelCapabilities::default()).expect("json");
        assert!(json.contains("\"textInput\""));
        assert!(json.contains("\"maxContextTokens\""));
        assert!(!json.contains("text_input"));

        let resolution =
            merge_capabilities(&ModelCapabilities::default(), Some(&with_reasoning()), None);
        let json = serde_json::to_string(&resolution).expect("json");
        assert!(json.contains("\"capabilities\""));
        assert!(json.contains("\"sources\""));
        assert!(json.contains("\"catalog\""));

        let value = CapabilityValue {
            value: resolution.reasoning,
            source: resolution.sources.reasoning,
        };
        assert!(value.value);
        assert_eq!(value.source, CapabilitySource::Catalog);
        assert_eq!(resolution.capabilities(), &resolution.capabilities);
        assert_eq!(
            resolution.clone().into_capabilities(),
            resolution.capabilities
        );
    }

    #[test]
    fn reasoning_effort_round_trips_the_public_names() {
        for effort in [
            ReasoningEffort::Minimal,
            ReasoningEffort::Low,
            ReasoningEffort::Medium,
            ReasoningEffort::High,
            ReasoningEffort::XHigh,
        ] {
            assert_eq!(ReasoningEffort::parse(effort.as_str()), Some(effort));
        }
        assert_eq!(
            ReasoningEffort::parse("x-high"),
            Some(ReasoningEffort::XHigh)
        );
        assert_eq!(ReasoningEffort::parse("unknown"), None);
    }
}
