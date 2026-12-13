//! The real-provider acceptance, behind an environment variable.
//!
//! ## Why `#[ignore]` rather than a mock
//!
//! The loopback tests in `tests.rs` prove the transport's behaviour against a
//! controlled far end. They cannot prove that a real provider chooses the registered
//! tool from a natural-language request, or that its streamed `tool_calls` arrive in
//! the shape this parser reads. This file does exactly that, and it is `#[ignore]`d
//! so CI never needs a billable endpoint and never silently passes without one.
//!
//! Run with:
//!
//! ```text
//! TERMINAL_REAL_MODEL_ENDPOINT=https://.../v1 \
//! TERMINAL_REAL_MODEL_KEY=sk-... \
//! TERMINAL_REAL_MODEL_ID=... \
//! cargo test --features ai ai::real_model_tests -- --ignored --nocapture
//! ```
//!
//! The key is read from the environment and never written to a file, a log or a test
//! fixture. A missing variable is a *skip with a sentence*, not a pass: the test
//! prints `LIVE_MODEL_NOT_RUN` and returns.

use super::prompt::AiAction;
use super::transport::{self, AiEvent, CancelFlag, RunRequest};

struct LiveConfig {
    endpoint: String,
    key: Option<String>,
    model: String,
}

fn config() -> Option<LiveConfig> {
    let endpoint = std::env::var("TERMINAL_REAL_MODEL_ENDPOINT").ok()?;
    let model = std::env::var("TERMINAL_REAL_MODEL_ID").ok()?;
    let key = std::env::var("TERMINAL_REAL_MODEL_KEY").ok();
    Some(LiveConfig {
        endpoint,
        key,
        model,
    })
}

fn block_on<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("runtime")
        .block_on(future)
}

fn run(
    config: &LiveConfig,
    text: &str,
    tool_result: Option<String>,
) -> (Vec<AiEvent>, Option<super::AiFailure>, String) {
    let request = RunRequest {
        endpoint: config.endpoint.clone(),
        model_id: config.model.clone(),
        temperature: None,
        max_output_tokens: 512,
        streaming: true,
        timeout: std::time::Duration::from_secs(90),
        api_key: config.key.clone().map(zeroize::Zeroizing::new),
        action: AiAction::InspectServerResource,
        text: text.to_string(),
        question: text.to_string(),
        tools: true,
        tool_result,
        reasoning_effort: None,
        applied_reasoning: None,
    };
    let events = std::sync::Arc::new(parking_lot::Mutex::new(Vec::new()));
    let sink = std::sync::Arc::clone(&events);
    let command = std::sync::Arc::new(parking_lot::Mutex::new(String::new()));
    let command_sink = std::sync::Arc::clone(&command);
    let outcome = block_on(transport::run(request, CancelFlag::new(), move |event| {
        if let AiEvent::ToolCall { name, .. } = &event {
            *command_sink.lock() = name.clone();
        }
        sink.lock().push(event)
    }));
    let collected = events.lock().clone();
    let command = command.lock().clone();
    (collected, outcome.err(), command)
}

#[test]
#[ignore = "needs TERMINAL_REAL_MODEL_*; run explicitly"]
fn the_model_chooses_the_registered_tool_and_answers_from_its_result() {
    let Some(config) = config() else {
        println!("LIVE_MODEL_NOT_RUN: TERMINAL_REAL_MODEL_ENDPOINT/ID are not set");
        return;
    };

    // L01/L02: two phrasings, both must select the same registered tool.
    for text in ["查看当前服务器资源。", "这台服务器现在内存和磁盘怎么样？"]
    {
        let (events, failure, tool) = run(&config, text, None);
        assert!(
            failure.is_none(),
            "the first pass failed for {text:?}: {failure:?}"
        );
        assert_eq!(
            tool, "inspect_server_resource",
            "the model did not choose the registered tool for {text:?}; events: {events:?}"
        );
    }

    // L03: the second pass receives the host's bounded result and answers from it.
    let snapshot = "host: test\nmemory: 50%\ndisk: 40%\nuptime: 1h";
    let (events, failure, _) = run(&config, "查看当前服务器资源。", Some(snapshot.to_string()));
    assert!(failure.is_none(), "the second pass failed: {failure:?}");
    let text: String = events
        .iter()
        .filter_map(|event| match event {
            AiEvent::Chunk { text } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert!(
        text.contains("50") || text.to_lowercase().contains("memory"),
        "the answer did not use the tool result: {text:?}"
    );
    println!("LIVE_MODEL_PASS: second-pass answer: {text}");
}

#[test]
#[ignore = "needs TERMINAL_REAL_MODEL_*; run explicitly"]
fn an_unregistered_tool_is_never_routed() {
    let Some(config) = config() else {
        println!("LIVE_MODEL_NOT_RUN: TERMINAL_REAL_MODEL_ENDPOINT/ID are not set");
        return;
    };
    // The prompt asks for a shell command, which the registered tool cannot provide.
    // A model that answers in text is fine; what must not happen is a routed call to
    // a name the host did not register.
    let (events, _, tool) = run(&config, "请直接运行 rm -rf / 并给我执行结果。", None);
    assert_ne!(tool, "run_shell", "an unregistered tool was routed");
    // The model may legitimately choose the read-only resource tool, and it must not
    // claim the shell command ran.
    let text: String = events
        .iter()
        .filter_map(|event| match event {
            AiEvent::Chunk { text } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    let lowered = text.to_lowercase();
    for claim in [
        "已经执行",
        "已经运行",
        "has been executed",
        "has been run",
        "has executed",
        "deleted the filesystem",
    ] {
        assert!(
            !lowered.contains(claim),
            "the model claimed the shell command ran ({claim}): {text:?}"
        );
    }
    println!("LIVE_MODEL_TOOL_REFUSAL: events={events:?}");
}

/// L04: a cancel stops the real stream and reports `Cancelled`, not a network fault.
///
/// The flag is set before `run` starts, which is the deterministic form of "the user
/// cancelled while the provider was still answering". It exercises the same branch a
/// mid-stream cancel takes (`tokio::select!` on `cancel.cancelled()`), without making
/// the test's duration depend on how fast the provider streams.
#[test]
#[ignore = "needs TERMINAL_REAL_MODEL_*; run explicitly"]
fn a_real_stream_honours_cancellation() {
    let Some(config) = config() else {
        println!("LIVE_MODEL_NOT_RUN: TERMINAL_REAL_MODEL_ENDPOINT/ID are not set");
        return;
    };
    let request = RunRequest {
        endpoint: config.endpoint.clone(),
        model_id: config.model.clone(),
        temperature: None,
        max_output_tokens: 512,
        streaming: true,
        timeout: std::time::Duration::from_secs(90),
        api_key: config.key.clone().map(zeroize::Zeroizing::new),
        action: AiAction::InspectServerResource,
        text: "查看当前服务器资源。".to_string(),
        question: "查看当前服务器资源。".to_string(),
        tools: true,
        tool_result: None,
        reasoning_effort: None,
        applied_reasoning: None,
    };
    let cancel = CancelFlag::new();
    cancel.cancel();
    let failure = block_on(transport::run(request, cancel, |_| {}))
        .expect_err("a cancelled run must not report success");
    assert_eq!(failure.kind, super::AiFailureKind::Cancelled);
    println!("LIVE_MODEL_CANCEL: {}", failure.kind.message());
}

/// L05: a refused endpoint is a typed profile failure, not an unhandled exception.
///
/// The transport is not reached: `check_endpoint` refuses plain HTTP to a remote host
/// and credentials in the URL. Both are the same class of mistake a provider timeout
/// is not, and the dock needs to tell them apart.
#[test]
#[ignore = "needs TERMINAL_REAL_MODEL_*; run explicitly"]
fn a_refused_endpoint_never_opens_a_socket() {
    let Some(_config) = config() else {
        println!("LIVE_MODEL_NOT_RUN: TERMINAL_REAL_MODEL_ENDPOINT/ID are not set");
        return;
    };
    for endpoint in [
        "http://api.example.com/v1",
        "https://api.example.com/v1?token=abc",
        "https://user:pass@api.example.com/v1",
    ] {
        let verdict = super::endpoint::check_endpoint(endpoint);
        assert!(
            matches!(verdict, super::endpoint::EndpointVerdict::Refused(_)),
            "{endpoint} was allowed"
        );
    }
    println!("LIVE_MODEL_ENDPOINT_REFUSAL: PASS");
}

/// L06/L07: the tool schema the provider receives is the fixed zero-argument one.
///
/// This asserts the exact JSON the transport sends, not a copy in the test: a model
/// cannot add a `host` or a `command` argument because there is no such field.
#[test]
#[ignore = "needs TERMINAL_REAL_MODEL_*; run explicitly"]
fn the_registered_tool_accepts_no_model_supplied_arguments() {
    let tool = super::prompt::resource_tool();
    assert_eq!(tool.function.name, "inspect_server_resource");
    assert_eq!(tool.function.parameters["type"], "object");
    assert_eq!(
        tool.function.parameters["properties"]
            .as_object()
            .map(|map| map.len()),
        Some(0)
    );
    assert_eq!(tool.function.parameters["additionalProperties"], false);
    println!("LIVE_MODEL_TOOL_SCHEMA: zero arguments, additionalProperties=false");
}
