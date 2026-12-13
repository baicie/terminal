//! AI requests on the backend side of the IPC boundary.
//!
//! ## What this module is for
//!
//! `docs/design/terminal-next/07-ux4-ai-inspector.md` §4 requires the request to go
//! out from Rust over `reqwest` behind an `ai` feature, with typed IPC commands, and
//! requires that "ordinary frontend queries, the Extension API, logs and error
//! objects cannot return the key". The first implementation of UX-4 posted the
//! request from the WebView instead: the key was read out of the vault into
//! JavaScript memory, and the five pre-flight refusals lived in the same trust domain
//! as the thing they guarded.
//!
//! The whole module is behind the non-default `ai` feature. A build without it has no
//! model transport at all — not a disabled one, an absent one — and
//! `scripts/check-ai-isolation.mjs` proves that by looking for this module's symbols
//! and for `reqwest` in the default dependency graph.
//!
//! ## What stays in the frontend, and why
//!
//! The context review UI, the approval, the run state machine and rendering stay
//! where the user is. What moved is everything that touches the network or the key:
//! the profile row is re-read here (including `enabled`, the endpoint and the
//! limits), the key is read here, the prompt is built here, and the SSE stream is
//! parsed here. The frontend sends a `profile_id`, an action, the approved text and
//! its digest — nothing else.
//!
//! ## The commands, and the one that is deliberately absent
//!
//! - `ai_available` — is this build capable of sending?
//! - `ai_profiles_list` — public fields only, never a reference or a key
//! - `ai_generate` — one run, streamed over a channel; refuses before sending
//! - `ai_cancel` — by `request_id`
//!
//! There is no `ai_read_secret(profile_id)`: a command that answered with a key would
//! rebuild exactly the exposure this module exists to remove.

mod catalog;
mod credential;
mod digest;
mod endpoint;
mod preset;
mod profile;
mod prompt;
mod provider;
mod transport;

#[cfg(all(test, feature = "ai"))]
mod ipc_tests;
#[cfg(all(test, feature = "ai"))]
mod real_model_tests;
#[cfg(all(test, feature = "ai"))]
mod tests;

use std::collections::HashMap;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};
use zeroize::Zeroizing;

pub use endpoint::{check_endpoint, EndpointVerdict};
pub use profile::ProfilePublic;
pub use prompt::AiAction;
pub use provider::ProviderInstancePublic;
pub use transport::{AiEvent, CancelFlag};

#[cfg(any(target_os = "macos", windows))]
use crate::credential_migration::MigrationSecretProvider;
#[cfg(any(target_os = "macos", windows))]
use crate::credential_ref::CredentialResourceType;
use crate::db_import::application_pool;
use crate::vault::{vault_read_secret, VaultReadError};

/// The hard ceiling on the text one request may carry.
///
/// Mirrors `MAX_CONTEXT_BYTES` in `packages/frontend/src/features/ai/context-review.ts`.
/// Checked again here, on the text that is about to be sent: the frontend's check
/// runs in the process this migration does not trust for it.
pub const MAX_CONTEXT_BYTES: usize = 64 * 1024;
/// The same bound the frontend applies to the bounded resource result.
pub const MAX_TOOL_RESULT_BYTES: usize = 4 * 1024;

/**
 * The separate question must be the prefix the approval digest covered.
 *
 * For chat the frontend approves `question` or `question\n\n<data>`. Accepting a
 * different question field would let the renderer change what the model is asked
 * while the digest still validates the text.
 */
fn chat_question_matches(action: prompt::AiAction, text: &str, question: &str) -> bool {
    if action != prompt::AiAction::Chat {
        return true;
    }
    if question.trim().is_empty() {
        return false;
    }
    text == question
        || text
            .strip_prefix(question)
            .is_some_and(|rest| rest.starts_with("\n\n"))
}

fn tools_allowed(
    action: prompt::AiAction,
    tool_result: Option<&str>,
    scope: Option<ResourceScope>,
) -> bool {
    tool_result.is_none()
        && (action == prompt::AiAction::InspectServerResource
            || (action == prompt::AiAction::Chat
                && scope == Some(ResourceScope::CurrentConnectionReadonly)))
}

/// The tool result belongs only to the resource action, and only within the
/// same UTF-8 byte ceiling the renderer applies.
fn validate_tool_result(
    action: prompt::AiAction,
    tool_result: Option<&str>,
    scope: Option<ResourceScope>,
) -> Result<(), AiFailure> {
    let Some(tool_result) = tool_result else {
        return Ok(());
    };
    let allowed = action == prompt::AiAction::InspectServerResource
        || (action == prompt::AiAction::Chat
            && scope == Some(ResourceScope::CurrentConnectionReadonly));
    if !allowed {
        return Err(AiFailure::with_message(
            AiFailureKind::BadResponse,
            "A tool result is only valid for inspect-server-resource.",
        ));
    }
    if tool_result.len() > MAX_TOOL_RESULT_BYTES {
        return Err(AiFailure::with_message(
            AiFailureKind::BadResponse,
            "The tool result is too large.",
        ));
    }
    Ok(())
}

/// The floor and ceiling for a stored `timeout_ms`, so a corrupt row cannot turn
/// into "no timeout at all" or "give up before the TCP handshake".
const MIN_TIMEOUT_MS: u64 = 1_000;
const MAX_TIMEOUT_MS: u64 = 300_000;

/// Why a run could not be attempted, or how it failed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiFailure {
    pub kind: AiFailureKind,
    /// A sentence for the user. Never contains the API key, the endpoint or a
    /// provider's response body.
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_ms: Option<u64>,
}

impl AiFailure {
    pub fn new(kind: AiFailureKind) -> Self {
        Self {
            kind,
            message: kind.message().to_string(),
            retry_after_ms: None,
        }
    }

    fn with_message(kind: AiFailureKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            retry_after_ms: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AiFailureKind {
    Unauthorized,
    Forbidden,
    RateLimited,
    Timeout,
    Offline,
    BadResponse,
    NoProfile,
    ProfileUnusable,
    ContextNotApproved,
    ContextChanged,
    ContextTooLarge,
    Cancelled,
    /// The profile's stored key reference could not be used.
    KeyUnreadable,
    /// This build has no `ai` feature.
    FeatureDisabled,
    /// A run with this request id is already in flight.
    Busy,
    /// The selected model cannot satisfy a requested capability.
    CapabilityUnsupported,
    /// The stream ended without the provider's own completion signal.
    ///
    /// Distinct from `BadResponse`, which means "nothing usable arrived". Here the
    /// answer arrived but stopped: the user may still want to read the part that
    /// came, and needs to know it is not the whole thing.
    Incomplete,
}

impl AiFailureKind {
    pub fn message(self) -> &'static str {
        match self {
            AiFailureKind::Unauthorized => {
                "The API key was rejected. Check the key for this model profile."
            }
            AiFailureKind::Forbidden => "This key is not allowed to use this model.",
            AiFailureKind::RateLimited => {
                "The provider is rate limiting this key. Try again shortly."
            }
            AiFailureKind::Timeout => "The model did not answer in time.",
            AiFailureKind::Offline => "The provider could not be reached.",
            AiFailureKind::BadResponse => {
                "The provider returned a response this app could not read."
            }
            AiFailureKind::Incomplete => {
                "The provider stopped mid-answer. What arrived is shown, but it is not \
                 the complete response."
            }
            AiFailureKind::NoProfile => "Choose a model profile first.",
            AiFailureKind::ProfileUnusable => "That model profile cannot be used right now.",
            AiFailureKind::ContextNotApproved => "Review and approve the text before sending it.",
            AiFailureKind::ContextChanged => {
                "The text changed after you approved it. Review it again."
            }
            AiFailureKind::ContextTooLarge => "That selection is too large to send.",
            AiFailureKind::Cancelled => "Cancelled.",
            AiFailureKind::KeyUnreadable => {
                "The stored API key could not be read. Unlock the vault, or save the key again."
            }
            AiFailureKind::FeatureDisabled => "AI is not enabled in this build of the app.",
            AiFailureKind::Busy => "Another request is already running. Wait for it or cancel it.",
            AiFailureKind::CapabilityUnsupported => {
                "The selected model does not support that capability."
            }
        }
    }
}

/// What the frontend sends to start a run.
///
/// The request carries the approval's destination snapshot inside `context`, but no
/// limits and no key. `ai_generate` re-reads the stored profile, refuses if the
/// snapshot no longer matches it, and builds the network request only from the row.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateRequest {
    pub request_id: String,
    pub profile_id: String,
    pub action: prompt::AiAction,
    pub context: ApprovedContext,
    /// A bounded host-produced tool result for the second pass.
    #[serde(default)]
    pub tool_result: Option<String>,
    /// Set only when the renderer explicitly asked for a read-only resource read.
    #[serde(default)]
    pub resource_scope: Option<ResourceScope>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ResourceScope {
    CurrentConnectionReadonly,
}

/// The approval payload version. A mismatch is refused, not migrated: an old
/// approval was made against different text or destination rules.
pub const APPROVAL_PROTOCOL_VERSION: u32 = 2;

/// The destination the user saw when they pressed Approve.
///
/// This is a comparison snapshot, not an override. The request is still built from
/// the profile re-read below; these values only prove the row still matches what the
/// user approved.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovedDestination {
    pub profile_id: String,
    pub endpoint: String,
    pub model_id: String,
}

/// The text the user approved, plus the digest they approved.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovedContext {
    pub text: String,
    /// The question the user typed, separate from the data block in `text`.
    #[serde(default)]
    pub question: String,
    /// True SHA-256 (lowercase hex) over the UTF-8 bytes of `text`.
    pub content_sha256: String,
    pub approved: bool,
    /// The action shown when the user approved the text. Compared with the
    /// request's action so an approval for "explain" cannot become "draft command".
    #[serde(default)]
    pub action: Option<prompt::AiAction>,
    #[serde(default)]
    pub approval_version: u32,
    /// Optional only so an old/malformed payload reaches a refusal instead of
    /// failing deserialization with an opaque Tauri error.
    #[serde(default)]
    pub destination: Option<ApprovedDestination>,
}

/// The outcome of `ai_generate` once the run has finished.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GenerateOutcome {
    /// Whether anything was sent. A refusal happens before the socket opens.
    pub sent: bool,
    /// Why nothing was sent, or how the run failed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub failure: Option<AiFailure>,
}

/// The runs in flight, so `ai_cancel` can find one by id.
///
/// One entry per request id rather than one global flag: two docks (or a dock and a
/// future surface) must not cancel each other, and a late cancel for a finished run
/// must be a no-op rather than tripping the flag of the next one.
#[derive(Default)]
pub struct AiRuns {
    in_flight: parking_lot::Mutex<HashMap<String, CancelFlag>>,
}

impl AiRuns {
    /// Register a run, or report that the id is taken.
    ///
    /// `None` is not a nicety. `insert` would replace the flag the earlier run is
    /// watching, and from that moment `ai_cancel` for that id trips a flag nobody reads
    /// while the real run keeps streaming — a Cancel button that reports success and
    /// does nothing. Refusing the duplicate makes the collision visible to the caller
    /// instead.
    ///
    /// The ids are generated by the frontend (`ai-run-<n>`), so a duplicate means two
    /// surfaces picked the same one. Refusing is the honest answer: the second run did
    /// not start, and no cancel will be lost for either.
    fn register(&self, request_id: &str) -> Option<CancelFlag> {
        let mut in_flight = self.in_flight.lock();
        if in_flight.contains_key(request_id) {
            return None;
        }
        let flag = CancelFlag::new();
        in_flight.insert(request_id.to_string(), flag.clone());
        Some(flag)
    }

    fn finish(&self, request_id: &str) {
        self.in_flight.lock().remove(request_id);
    }

    fn cancel(&self, request_id: &str) -> bool {
        match self.in_flight.lock().get(request_id) {
            Some(flag) => {
                flag.cancel();
                true
            }
            None => false,
        }
    }
}

/// Is this build capable of sending?
///
/// The command itself is only registered when the `ai` feature is compiled, so
/// reaching it is the capability check. Profile presence is a separate question
/// answered by `ai_profiles_list`; conflating the two turned "nothing configured
/// yet" into "this build has no AI" and hid the setup UI.
#[tauri::command]
pub async fn ai_available<R: Runtime>(_app: AppHandle<R>) -> Result<bool, String> {
    Ok(true)
}

/// Every configured profile, public fields only.
#[tauri::command]
pub async fn ai_profiles_list<R: Runtime>(app: AppHandle<R>) -> Result<Vec<ProfilePublic>, String> {
    let pool = application_pool(&app).await?;
    profile::list(&pool).await
}

/// Provider instances, public fields only. The credential reference is not exposed.
#[tauri::command]
pub async fn ai_providers_list<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<ProviderInstancePublic>, String> {
    let pool = application_pool(&app).await?;
    provider::list(&pool).await
}

/// Cancel one run by id. A run id that is not in flight is not an error.
#[tauri::command]
pub fn ai_cancel(runs: State<'_, AiRuns>, request_id: String) -> bool {
    runs.cancel(&request_id)
}

/// A Test Connection request. It never carries Terminal context.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTestRequest {
    pub provider_instance_id: String,
    #[serde(default)]
    pub model_id: Option<String>,
    pub request_id: String,
}

/// The public result of one connection test. No response body or header is returned.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderTestOutcome {
    pub status: String,
    pub message: String,
    pub latency_ms: u64,
    pub tested_at: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
}

/// A user-triggered model-list request. It carries no Terminal context.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderDiscoveryRequest {
    pub provider_instance_id: String,
    pub request_id: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredModel {
    pub model_id: String,
    pub display_name: String,
}

/// Discover models through the OpenAI-compatible `/models` endpoint.
///
/// The response is treated as untrusted metadata: only bounded string ids are
/// retained, capabilities are left as the conservative catalog defaults, and the
/// provider body never crosses the IPC boundary.
#[tauri::command]
pub async fn ai_models_discover<R: Runtime>(
    app: AppHandle<R>,
    request: ProviderDiscoveryRequest,
) -> Result<Vec<DiscoveredModel>, String> {
    if request.request_id.trim().is_empty() {
        return Err("a model discovery request needs an id".to_string());
    }
    let pool = application_pool(&app).await?;
    let Some(instance) = provider::load(&pool, &request.provider_instance_id).await? else {
        return Err("That provider instance does not exist.".to_string());
    };
    instance.validate_for_use()?;
    let api_key = read_provider_api_key(&app, &instance).await?;
    let http = transport::client(Duration::from_secs(15));
    let mut builder = http.get(endpoint::models_url(&instance.base_url));
    if let Some(key) = api_key.as_ref() {
        builder = builder.header("authorization", format!("Bearer {}", key.as_str()));
    }
    let response = builder
        .send()
        .await
        .map_err(|error| format!("the provider could not be reached: {error}"))?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(match status {
            401 => "the provider rejected the stored key".to_string(),
            403 => "the provider forbids model discovery for this key".to_string(),
            429 => "the provider is rate limiting model discovery".to_string(),
            _ => format!("the provider returned HTTP {status} for model discovery"),
        });
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| format!("the model list could not be read: {error}"))?;
    if bytes.len() > 1024 * 1024 {
        return Err("the provider model list is too large".to_string());
    }
    let models = catalog::parse_discovered_models(&bytes)?
        .into_iter()
        .map(|(model_id, display_name)| DiscoveredModel {
            model_id,
            display_name,
        })
        .collect::<Vec<_>>();
    let observed_at = now_ms();
    let capabilities = serde_json::to_string(&catalog::ModelCapabilities::default())
        .map_err(|_| "the default capabilities could not be encoded".to_string())?;
    for model in &models {
        sqlx::query(
            "INSERT INTO ai_model_catalog \
             (provider_instance_id, model_id, display_name, source, context_window, \
              max_output_tokens, capabilities_json, reasoning_efforts_json, \
              deprecated_at, observed_at) \
             VALUES (?, ?, ?, 'discovery', NULL, NULL, ?, '[]', NULL, ?) \
             ON CONFLICT(provider_instance_id, model_id) DO UPDATE SET \
              display_name = excluded.display_name, source = 'discovery', \
              observed_at = excluded.observed_at",
        )
        .bind(&instance.id)
        .bind(&model.model_id)
        .bind(&model.display_name)
        .bind(&capabilities)
        .bind(observed_at)
        .execute(&pool)
        .await
        .map_err(|error| format!("could not save a discovered model: {error}"))?;
    }
    log::info!(
        "provider discovery {} returned {} model(s)",
        request.request_id,
        models.len()
    );
    Ok(models)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn test_status_from_failure(kind: AiFailureKind) -> &'static str {
    match kind {
        AiFailureKind::Unauthorized => "unauthorized",
        AiFailureKind::Forbidden => "forbidden",
        AiFailureKind::RateLimited => "rate-limited",
        AiFailureKind::Timeout | AiFailureKind::Offline => "offline",
        AiFailureKind::BadResponse | AiFailureKind::Incomplete => "unsupported-protocol",
        AiFailureKind::KeyUnreadable => "missing-credential",
        AiFailureKind::NoProfile | AiFailureKind::ProfileUnusable => "unconfigured",
        AiFailureKind::Cancelled => "ready",
        _ => "offline",
    }
}

fn configuration_status(error: &str, damaged: bool) -> &'static str {
    if error.contains("disabled") {
        "disabled"
    } else if error.contains("credential") {
        if damaged {
            "damaged-credential-ref"
        } else {
            "missing-credential"
        }
    } else if error.contains("endpoint") {
        "endpoint-refused"
    } else if error.contains("protocol")
        || error.contains("preset")
        || error.contains("authentication")
    {
        "unsupported-protocol"
    } else {
        "unconfigured"
    }
}

/// Resolve the public model id for a test: explicit id first, then the first catalog row.
async fn provider_test_model(
    pool: &sqlx::Pool<sqlx::Sqlite>,
    instance_id: &str,
    requested: Option<&str>,
) -> Result<String, String> {
    if let Some(model) = requested.map(str::trim).filter(|model| !model.is_empty()) {
        return Ok(model.to_string());
    }
    let row = sqlx::query_as::<_, (String,)>(
        "SELECT model_id FROM ai_model_catalog WHERE provider_instance_id = ? \
         ORDER BY model_id ASC LIMIT 1",
    )
    .bind(instance_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| format!("could not read the model catalog: {error}"))?;
    row.map(|(model,)| model)
        .ok_or_else(|| "add a model to this provider before testing".to_string())
}

async fn persist_provider_test(
    pool: &sqlx::Pool<sqlx::Sqlite>,
    instance_id: &str,
    status: &str,
    message: &str,
    tested_at: i64,
) -> Result<(), String> {
    sqlx::query(
        "UPDATE ai_provider_instances SET status = ?, status_detail = ?, \
         last_tested_at = ?, updated_at = ? WHERE id = ?",
    )
    .bind(status)
    .bind(message)
    .bind(tested_at)
    .bind(tested_at)
    .bind(instance_id)
    .execute(pool)
    .await
    .map_err(|error| format!("could not persist the connection test: {error}"))?;
    Ok(())
}

/// Test one provider instance with a minimal, non-terminal-context request.
///
/// This is a user-triggered action. It persists only the public status summary and
/// never returns a provider response body.
#[tauri::command]
pub async fn ai_provider_test<R: Runtime>(
    app: AppHandle<R>,
    runs: State<'_, AiRuns>,
    request: ProviderTestRequest,
) -> Result<ProviderTestOutcome, String> {
    if request.request_id.trim().is_empty() {
        return Err("a test needs a request id".to_string());
    }
    let started = Instant::now();
    let tested_at = now_ms();
    let pool = application_pool(&app).await?;
    let Some(instance) = provider::load(&pool, &request.provider_instance_id).await? else {
        return Err("That provider instance does not exist.".to_string());
    };
    let model_id = provider_test_model(&pool, &instance.id, request.model_id.as_deref()).await?;

    let config_problem = instance.validate_for_use().err();
    if let Some(problem) = config_problem {
        let status = configuration_status(
            &problem,
            matches!(
                instance.credential_state(),
                credential::CredentialState::Damaged
            ),
        );
        persist_provider_test(&pool, &instance.id, status, &problem, tested_at).await?;
        return Ok(ProviderTestOutcome {
            status: status.to_string(),
            message: problem,
            latency_ms: started.elapsed().as_millis() as u64,
            tested_at,
            model_id: Some(model_id),
        });
    }

    let api_key = match read_provider_api_key(&app, &instance).await {
        Ok(key) => key,
        Err(reason) => {
            log::warn!("provider test could not read its key: {reason}");
            let status = "missing-credential";
            persist_provider_test(&pool, &instance.id, status, status, tested_at).await?;
            return Ok(ProviderTestOutcome {
                status: status.to_string(),
                message: status.to_string(),
                latency_ms: started.elapsed().as_millis() as u64,
                tested_at,
                model_id: Some(model_id),
            });
        }
    };

    let Some(cancel) = runs.register(&request.request_id) else {
        return Err("Another AI request is already running.".to_string());
    };
    let outcome = transport::run(
        transport::RunRequest {
            endpoint: instance.base_url.clone(),
            model_id: model_id.clone(),
            temperature: None,
            max_output_tokens: 16,
            streaming: false,
            timeout: Duration::from_secs(15),
            api_key,
            action: AiAction::Chat,
            text: "Reply with the single word OK.".to_string(),
            question: String::new(),
            tools: false,
            tool_result: None,
            reasoning_effort: None,
            applied_reasoning: None,
        },
        cancel,
        |_event| {},
    )
    .await;
    runs.finish(&request.request_id);

    let (status, message) = match outcome {
        Ok(()) => (
            "reachable".to_string(),
            "The provider answered.".to_string(),
        ),
        Err(failure) => (
            test_status_from_failure(failure.kind).to_string(),
            failure.message,
        ),
    };
    persist_provider_test(&pool, &instance.id, &status, &message, tested_at).await?;
    Ok(ProviderTestOutcome {
        status,
        message,
        latency_ms: started.elapsed().as_millis() as u64,
        tested_at,
        model_id: Some(model_id),
    })
}

/// Run one generation, streaming events over `on_event`.
///
/// The refusals are checked in this order, and each happens before a socket opens:
/// feature, approved, digest, size, profile existence, profile enabled, endpoint,
/// key readability. The returned outcome says whether anything was sent, so the
/// frontend can distinguish "refused" from "failed mid-answer".
#[tauri::command]
pub async fn ai_generate<R: Runtime>(
    app: AppHandle<R>,
    runs: State<'_, AiRuns>,
    request: GenerateRequest,
    on_event: Channel<AiEvent>,
) -> Result<GenerateOutcome, String> {
    // ---- the checks that need no I/O ----
    if request.context.approval_version != APPROVAL_PROTOCOL_VERSION {
        return Ok(GenerateOutcome {
            sent: false,
            failure: Some(AiFailure::with_message(
                AiFailureKind::ContextChanged,
                "This approval was made by an older version. Review the text and send it again.",
            )),
        });
    }
    if !request.context.approved {
        return Ok(refused(AiFailureKind::ContextNotApproved));
    }
    if request.context.action != Some(request.action) {
        return Ok(GenerateOutcome {
            sent: false,
            failure: Some(AiFailure::with_message(
                AiFailureKind::ContextChanged,
                "The action changed after you approved the text. Review it again.",
            )),
        });
    }
    let Some(destination) = request.context.destination.as_ref() else {
        return Ok(GenerateOutcome {
            sent: false,
            failure: Some(AiFailure::with_message(
                AiFailureKind::ContextChanged,
                "The approved destination is missing. Review the destination and send again.",
            )),
        });
    };
    if destination.profile_id != request.profile_id {
        return Ok(GenerateOutcome {
            sent: false,
            failure: Some(AiFailure::with_message(
                AiFailureKind::ContextChanged,
                "The model profile changed after you approved it. Review the destination and send again.",
            )),
        });
    }
    // Recompute the digest over the text that will actually be sent. Trusting the
    // digest the caller supplied would make this check decorative.
    if digest::digest(&request.context.text) != request.context.content_sha256 {
        return Ok(refused(AiFailureKind::ContextChanged));
    }
    if !chat_question_matches(
        request.action,
        &request.context.text,
        &request.context.question,
    ) {
        return Ok(GenerateOutcome {
            sent: false,
            failure: Some(AiFailure::with_message(
                AiFailureKind::ContextChanged,
                "The question does not match the approved text. Review it and send again.",
            )),
        });
    }
    if request.context.text.is_empty() {
        // Not `context-too-large`: an empty selection is a different mistake with a
        // different fix, and reporting it as a size problem would send the user
        // looking for text to trim that is not there.
        return Ok(GenerateOutcome {
            sent: false,
            failure: Some(AiFailure::with_message(
                AiFailureKind::ContextNotApproved,
                "There is no text to send.",
            )),
        });
    }
    if request.context.text.len() > MAX_CONTEXT_BYTES {
        // The frontend measures UTF-8 bytes; `len()` on a `str` is that same number.
        return Ok(refused(AiFailureKind::ContextTooLarge));
    }
    if request.request_id.trim().is_empty() {
        return Err("a run needs a request id".to_string());
    }
    if let Err(failure) = validate_tool_result(
        request.action,
        request.tool_result.as_deref(),
        request.resource_scope,
    ) {
        return Ok(GenerateOutcome {
            sent: false,
            failure: Some(failure),
        });
    }
    let allow_tools = tools_allowed(
        request.action,
        request.tool_result.as_deref(),
        request.resource_scope,
    );

    // ---- the profile, re-read rather than trusted ----
    let pool = application_pool(&app).await?;
    let Some(profile) = profile::load(&pool, &request.profile_id).await? else {
        return Ok(refused(AiFailureKind::NoProfile));
    };
    if !profile.enabled {
        return Ok(refused(AiFailureKind::ProfileUnusable));
    }
    match check_endpoint(&profile.endpoint) {
        EndpointVerdict::Allowed => {}
        EndpointVerdict::Refused(_) => {
            return Ok(refused(AiFailureKind::ProfileUnusable));
        }
    }
    // Compare the approval snapshot with the row that will actually be used. A
    // profile edited in another window keeps its id, so matching only on that id
    // would send the approved text somewhere the user never saw.
    if !approval_destination_matches(
        destination,
        &profile.id,
        &profile.endpoint,
        &profile.model_id,
    ) {
        return Ok(GenerateOutcome {
            sent: false,
            failure: Some(AiFailure::with_message(
                AiFailureKind::ContextChanged,
                "The model profile changed after you approved it. Review the destination and send again.",
            )),
        });
    }
    if let Some(problem) = profile.secret_problem() {
        log::warn!("ai profile has an unusable key reference: {problem}");
        return Ok(refused(AiFailureKind::KeyUnreadable));
    }

    let catalog_entry = catalog::load_entry(
        &pool,
        profile.provider_instance_id.as_deref().unwrap_or_default(),
        &profile.model_id,
    )
    .await?;
    let applied_reasoning = match catalog::resolve_reasoning(
        profile.reasoning_effort.as_deref(),
        catalog_entry.as_ref(),
    ) {
        Ok(reasoning) => reasoning,
        Err(message) => {
            return Ok(GenerateOutcome {
                sent: false,
                failure: Some(AiFailure::with_message(
                    AiFailureKind::CapabilityUnsupported,
                    message,
                )),
            })
        }
    };
    let reasoning_effort = applied_reasoning.as_ref().and_then(|reasoning| {
        reasoning
            .adapter_field
            .as_ref()
            .map(|_| reasoning.applied.clone())
    });

    // ---- the key, read here and never returned ----
    let api_key = match read_profile_api_key(&app, &profile).await {
        Ok(key) => key,
        Err(reason) => {
            log::warn!("could not read the ai profile key: {reason}");
            return Ok(refused(AiFailureKind::KeyUnreadable));
        }
    };

    let timeout = Duration::from_millis(
        profile
            .timeout_ms
            .clamp(MIN_TIMEOUT_MS as i64, MAX_TIMEOUT_MS as i64) as u64,
    );
    let run_request = transport::RunRequest {
        endpoint: profile.endpoint.clone(),
        model_id: profile.model_id.clone(),
        temperature: profile.temperature,
        max_output_tokens: profile.max_output_tokens.clamp(1, 32_000),
        streaming: profile.streaming,
        timeout,
        api_key,
        action: request.action,
        text: request.context.text,
        question: request.context.question,
        tools: allow_tools,
        tool_result: request.tool_result,
        reasoning_effort,
        applied_reasoning,
    };

    // Registered *before* the first byte so a Cancel that arrives while the request
    // is still resolving (DNS, TLS) is not lost.
    //
    // A duplicate id is refused rather than allowed to overwrite: replacing the flag
    // would leave the earlier run uncancellable. `sent: false` is accurate — nothing
    // has gone out for *this* attempt. The earlier run is untouched and still
    // cancellable under its own flag.
    let Some(cancel) = runs.register(&request.request_id) else {
        return Ok(GenerateOutcome {
            sent: false,
            failure: Some(AiFailure::new(AiFailureKind::Busy)),
        });
    };
    let emit_channel = on_event.clone();
    let emit = move |event: AiEvent| {
        // A send failure means the webview is gone. The run keeps going rather than
        // aborting, so the cleanup below still runs; there is just nobody to tell.
        let _ = emit_channel.send(event);
    };

    let outcome = transport::run(run_request, cancel, emit).await;
    runs.finish(&request.request_id);
    Ok(match outcome {
        Ok(()) => GenerateOutcome {
            sent: true,
            failure: None,
        },
        Err(failure) => GenerateOutcome {
            // Past this point the socket was opened, so "nothing was sent" would be
            // wrong even for a cancellation.
            sent: true,
            failure: Some(failure),
        },
    })
}

/// Does the approval still name the row that will actually be used?
///
/// Endpoint comparison is normalized so a trailing slash is not treated as a new
/// destination. Profile id and model are exact matches.
fn approval_destination_matches(
    destination: &ApprovedDestination,
    profile_id: &str,
    profile_endpoint: &str,
    profile_model_id: &str,
) -> bool {
    if destination.profile_id != profile_id || destination.model_id != profile_model_id {
        return false;
    }
    match (
        endpoint::canonical_endpoint(&destination.endpoint),
        endpoint::canonical_endpoint(profile_endpoint),
    ) {
        (Some(approved), Some(current)) => approved == current,
        _ => false,
    }
}

/// Read one profile's API key into a zeroizing buffer, without crossing IPC.
async fn read_profile_api_key<R: Runtime>(
    app: &AppHandle<R>,
    profile: &profile::Profile,
) -> Result<Option<Zeroizing<String>>, String> {
    if let Some(key) = profile.secret_key() {
        return match vault_read_secret(&key) {
            Ok(value) => Ok(Some(Zeroizing::new(value))),
            Err(VaultReadError::NotFound) => {
                Err("the vault does not hold the referenced key".into())
            }
            Err(error) => Err(format!("the vault read failed: {}", error.kind())),
        };
    }
    let Some((provider, version, ref_profile)) = profile.secret_system() else {
        return Ok(None);
    };
    let local_profile = crate::credential_keychain::local_profile_id(app)?;
    if let Some(bound) = ref_profile {
        if bound != local_profile {
            return Err("the key is bound to a different local profile".into());
        }
    }
    let secret = read_system_secret(provider, &local_profile, &profile.id, version).await?;
    Ok(secret)
}

/// Resolve a provider instance's key for Test Connection without crossing IPC.
async fn read_provider_api_key<R: Runtime>(
    app: &AppHandle<R>,
    instance: &provider::ProviderInstance,
) -> Result<Option<Zeroizing<String>>, String> {
    let binding = instance.credential_binding();
    if let Some(key) = binding.vault_key(&instance.id) {
        return match vault_read_secret(&key) {
            Ok(value) => Ok(Some(Zeroizing::new(value))),
            Err(VaultReadError::NotFound) => {
                Err("the vault does not hold the referenced key".into())
            }
            Err(error) => Err(format!("the vault read failed: {}", error.kind())),
        };
    }
    let Some(system) = binding.system_binding() else {
        return Ok(None);
    };
    let local_profile = crate::credential_keychain::local_profile_id(app)?;
    if let Some(bound) = system.profile_id {
        if bound != local_profile {
            return Err("the key is bound to a different local profile".into());
        }
    }
    read_system_secret(
        system.provider,
        &local_profile,
        &instance.id,
        system.version,
    )
    .await
}

#[cfg(target_os = "macos")]
async fn read_system_secret(
    provider: &str,
    local_profile: &str,
    resource_id: &str,
    version: u64,
) -> Result<Option<Zeroizing<String>>, String> {
    if provider != "system-keychain" {
        return Err(format!(
            "provider {provider} is not available on this platform"
        ));
    }
    let backend = crate::credential_keychain::MacOsKeychainProvider::new(
        crate::credential_keychain::SYSTEM_KEYCHAIN_SERVICE,
        local_profile,
    )?;
    backend
        .read(
            CredentialResourceType::Model,
            resource_id,
            version,
            "password",
        )
        .await
}

#[cfg(windows)]
async fn read_system_secret(
    provider: &str,
    local_profile: &str,
    resource_id: &str,
    version: u64,
) -> Result<Option<Zeroizing<String>>, String> {
    if provider != "windows-credential-manager" {
        return Err(format!(
            "provider {provider} is not available on this platform"
        ));
    }
    let backend = crate::credential_windows::platform_provider(local_profile)?;
    backend
        .read(
            CredentialResourceType::Model,
            resource_id,
            version,
            "password",
        )
        .await
}

#[cfg(not(any(target_os = "macos", windows)))]
async fn read_system_secret(
    provider: &str,
    _local_profile: &str,
    _resource_id: &str,
    _version: u64,
) -> Result<Option<Zeroizing<String>>, String> {
    Err(format!(
        "provider {provider} is not implemented in this build"
    ))
}

fn refused(kind: AiFailureKind) -> GenerateOutcome {
    GenerateOutcome {
        sent: false,
        failure: Some(AiFailure::new(kind)),
    }
}
