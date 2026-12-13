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
use sqlx::{Pool, Sqlite};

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

/// The user-facing reasoning level. `off` is a real choice, distinct from
/// `provider-default` (which is represented by no stored value).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ReasoningLevel {
    Off,
    Minimal,
    Low,
    Medium,
    High,
    Xhigh,
}

impl ReasoningLevel {
    pub const fn as_str(self) -> &'static str {
        match self {
            ReasoningLevel::Off => "off",
            ReasoningLevel::Minimal => "minimal",
            ReasoningLevel::Low => "low",
            ReasoningLevel::Medium => "medium",
            ReasoningLevel::High => "high",
            ReasoningLevel::Xhigh => "xhigh",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "off" => Some(ReasoningLevel::Off),
            "minimal" => Some(ReasoningLevel::Minimal),
            "low" => Some(ReasoningLevel::Low),
            "medium" => Some(ReasoningLevel::Medium),
            "high" => Some(ReasoningLevel::High),
            "xhigh" | "x-high" | "extra-high" => Some(ReasoningLevel::Xhigh),
            _ => None,
        }
    }

    pub const fn budget_tokens(self) -> u32 {
        match self {
            ReasoningLevel::Off => 0,
            ReasoningLevel::Minimal => 1_024,
            ReasoningLevel::Low => 2_048,
            ReasoningLevel::Medium => 4_096,
            ReasoningLevel::High => 8_192,
            ReasoningLevel::Xhigh => 16_384,
        }
    }
}

/// What was requested and what the OpenAI-compatible adapter can actually send.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppliedReasoning {
    pub requested: String,
    pub applied: String,
    pub adapter_field: Option<String>,
    pub budget_tokens: Option<u32>,
    pub fallback: String,
}

/// The catalog row the runtime needs for capability/reasoning checks.
#[derive(Debug, Clone)]
pub struct CatalogEntry {
    pub capabilities: ModelCapabilities,
    pub reasoning_efforts: Vec<ReasoningEffort>,
    pub observed_at: i64,
}

#[derive(sqlx::FromRow)]
struct CatalogRow {
    capabilities_json: String,
    reasoning_efforts_json: String,
    observed_at: i64,
}

/// Read one catalog entry. A missing row is `None`; malformed JSON is a public
/// catalog error and must not be interpreted as "all capabilities supported".
pub async fn load_entry(
    pool: &Pool<Sqlite>,
    provider_instance_id: &str,
    model_id: &str,
) -> Result<Option<CatalogEntry>, String> {
    let row = sqlx::query_as::<_, CatalogRow>(
        "SELECT capabilities_json, reasoning_efforts_json, observed_at \
         FROM ai_model_catalog WHERE provider_instance_id = ? AND model_id = ?",
    )
    .bind(provider_instance_id)
    .bind(model_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| format!("could not read the model catalog: {error}"))?;
    let Some(row) = row else {
        return Ok(None);
    };
    let capabilities = serde_json::from_str::<ModelCapabilities>(&row.capabilities_json)
        .map_err(|_| "the model catalog capabilities are malformed".to_string())?;
    let reasoning_efforts =
        serde_json::from_str::<Vec<ReasoningEffort>>(&row.reasoning_efforts_json)
            .map_err(|_| "the model catalog reasoning levels are malformed".to_string())?;
    Ok(Some(CatalogEntry {
        capabilities,
        reasoning_efforts,
        observed_at: row.observed_at,
    }))
}

/// Resolve a stored reasoning level before the request is sent.
///
/// P0 refuses unsupported levels instead of silently mapping them to another
/// provider field. `None` means "provider default"; `off` means no reasoning
/// field at all. The caller records the returned pair on the model step.
pub fn resolve_reasoning(
    requested: Option<&str>,
    catalog: Option<&CatalogEntry>,
) -> Result<Option<AppliedReasoning>, String> {
    let Some(raw) = requested.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    let level =
        ReasoningLevel::parse(raw).ok_or_else(|| format!("unknown reasoning level `{raw}`"))?;
    if level == ReasoningLevel::Off {
        return Ok(Some(AppliedReasoning {
            requested: level.as_str().to_string(),
            applied: level.as_str().to_string(),
            adapter_field: None,
            budget_tokens: Some(0),
            fallback: "none".to_string(),
        }));
    }
    let Some(catalog) = catalog else {
        return Err("the selected model has no capability entry for reasoning".to_string());
    };
    if !catalog.capabilities.reasoning
        || !catalog
            .reasoning_efforts
            .iter()
            .any(|effort| effort.as_str() == level.as_str())
    {
        return Err(format!(
            "model does not support reasoning level `{}`",
            level.as_str()
        ));
    }
    Ok(Some(AppliedReasoning {
        requested: level.as_str().to_string(),
        applied: level.as_str().to_string(),
        adapter_field: Some("reasoning_effort".to_string()),
        budget_tokens: Some(level.budget_tokens()),
        fallback: "none".to_string(),
    }))
}

/// Parse an OpenAI-compatible `/models` body into bounded `(id, display_name)` pairs.
///
/// Everything beyond ids and display names is discarded. Invalid entries are skipped,
/// duplicates are collapsed, and the result is capped so a hostile provider cannot
/// grow the settings page without bound.
pub fn parse_discovered_models(body: &[u8]) -> Result<Vec<(String, String)>, String> {
    let parsed: serde_json::Value = serde_json::from_slice(body)
        .map_err(|_| "the provider model list is not valid JSON".to_string())?;
    let entries = parsed
        .get("data")
        .and_then(serde_json::Value::as_array)
        .ok_or_else(|| "the provider model list has no data array".to_string())?;
    let mut seen = std::collections::HashSet::new();
    let mut models = Vec::new();
    for entry in entries.iter().take(200) {
        let Some(id) = entry.get("id").and_then(serde_json::Value::as_str) else {
            continue;
        };
        let id = id.trim();
        if id.is_empty() || id.len() > 200 || !seen.insert(id.to_string()) {
            continue;
        }
        let display_name = entry
            .get("name")
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|name| !name.is_empty() && name.len() <= 200)
            .unwrap_or(id)
            .to_string();
        models.push((id.to_string(), display_name));
    }
    Ok(models)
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

    fn reasoning_entry() -> CatalogEntry {
        CatalogEntry {
            capabilities: with_reasoning(),
            reasoning_efforts: vec![ReasoningEffort::Low, ReasoningEffort::High],
            observed_at: 1,
        }
    }

    #[test]
    fn off_is_a_real_level_and_never_sends_a_provider_field() {
        let applied = resolve_reasoning(Some("off"), None).unwrap().unwrap();
        assert_eq!(applied.requested, "off");
        assert_eq!(applied.applied, "off");
        assert_eq!(applied.adapter_field, None);
        assert_eq!(applied.budget_tokens, Some(0));
    }

    #[test]
    fn a_catalog_supported_level_maps_to_the_provider_field() {
        let applied = resolve_reasoning(Some("high"), Some(&reasoning_entry()))
            .unwrap()
            .unwrap();
        assert_eq!(applied.requested, "high");
        assert_eq!(applied.applied, "high");
        assert_eq!(applied.adapter_field.as_deref(), Some("reasoning_effort"));
        assert_eq!(applied.budget_tokens, Some(8_192));
    }

    #[test]
    fn unsupported_or_unknown_levels_are_refused_before_sending() {
        assert!(resolve_reasoning(Some("xhigh"), Some(&reasoning_entry())).is_err());
        assert!(resolve_reasoning(Some("high"), None).is_err());
    }

    #[test]
    fn discovery_keeps_bounded_ids_and_deduplicates() {
        let body = br#"{"data":[{"id":"a","name":"A"},{"id":"a"},{"id":""},{"id":42},{"id":"b"}]}"#;
        assert_eq!(
            parse_discovered_models(body).unwrap(),
            vec![
                ("a".to_string(), "A".to_string()),
                ("b".to_string(), "b".to_string())
            ]
        );
        assert!(parse_discovered_models(b"not json").is_err());
        assert!(parse_discovered_models(br#"{"models":[]}"#).is_err());
    }
}
