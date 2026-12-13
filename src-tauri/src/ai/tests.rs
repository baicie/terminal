//! The AI transport against a real loopback HTTP server.
//!
//! The design (§10) asks for exactly this: "a real local fake HTTP server covering
//! every status; Mock PASS and `REAL_MODEL_E2E` kept separate". Nothing here is a
//! mock of `reqwest` — the request is really sent, the server really answers, and the
//! SSE body really streams. What is fake is only the far end.
//!
//! The refusals are tested through [`super::ai_generate`] itself where they need a
//! database and a vault; the parts that need neither are tested at the unit level in
//! their own modules (digest, endpoint, prompt, profile).

use std::io::{BufRead, BufReader, Write as _};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc;
use std::sync::Arc;
use std::thread;

use super::prompt::AiAction;
use super::transport::{self, AiEvent, CancelFlag, RunRequest};
use super::{approval_destination_matches, AiFailureKind, AiRuns, ApprovedDestination};

#[test]
fn tools_are_only_enabled_for_the_first_resource_turn() {
    assert!(super::tools_allowed(
        AiAction::InspectServerResource,
        None,
        None
    ));
    assert!(!super::tools_allowed(
        AiAction::InspectServerResource,
        Some("{}"),
        None,
    ));
    assert!(!super::tools_allowed(
        AiAction::ExplainSelection,
        None,
        None
    ));
    assert!(!super::tools_allowed(AiAction::DraftCommand, None, None));
    assert!(super::tools_allowed(
        AiAction::Chat,
        None,
        Some(super::ResourceScope::CurrentConnectionReadonly),
    ));
    assert!(!super::tools_allowed(AiAction::Chat, None, None));
}

#[test]
fn a_chat_question_must_match_the_approved_text() {
    assert!(super::chat_question_matches(
        AiAction::Chat,
        "How much disk is free?",
        "How much disk is free?"
    ));
    assert!(super::chat_question_matches(
        AiAction::Chat,
        "How much disk is free?\n\nReferenced measurements: disk 5%",
        "How much disk is free?"
    ));
    assert!(!super::chat_question_matches(
        AiAction::Chat,
        "A different approved body",
        "How much disk is free?"
    ));
    assert!(!super::chat_question_matches(
        AiAction::Chat,
        "How much disk is free?",
        ""
    ));
    assert!(super::chat_question_matches(
        AiAction::ExplainSelection,
        "kubectl get pods",
        ""
    ));
}

#[test]
fn tool_results_are_bounded_and_only_valid_for_resource_inspection() {
    assert!(super::validate_tool_result(AiAction::InspectServerResource, None, None).is_ok());
    assert!(super::validate_tool_result(
        AiAction::InspectServerResource,
        Some(&"a".repeat(super::MAX_TOOL_RESULT_BYTES)),
        None,
    )
    .is_ok());
    for result in [
        "a".repeat(super::MAX_TOOL_RESULT_BYTES + 1),
        "中文".repeat(super::MAX_TOOL_RESULT_BYTES / 3 + 1),
    ] {
        let failure = super::validate_tool_result(
            AiAction::InspectServerResource,
            Some(result.as_str()),
            None,
        )
        .expect_err("an oversized tool result must be refused");
        assert_eq!(failure.kind, AiFailureKind::BadResponse);
    }
    let wrong_action =
        super::validate_tool_result(AiAction::ExplainSelection, Some("host: test"), None)
            .expect_err("a tool result on another action must be refused");
    assert_eq!(wrong_action.kind, AiFailureKind::BadResponse);
    assert!(super::validate_tool_result(
        AiAction::Chat,
        Some("host: test"),
        Some(super::ResourceScope::CurrentConnectionReadonly),
    )
    .is_ok());
}

#[test]
fn approval_destination_must_match_the_profile_that_will_be_used() {
    let destination = ApprovedDestination {
        profile_id: "p-1".into(),
        endpoint: "https://api.example.com/v1/".into(),
        model_id: "model-a".into(),
    };
    assert!(approval_destination_matches(
        &destination,
        "p-1",
        "https://api.example.com/v1",
        "model-a"
    ));
    assert!(
        !approval_destination_matches(
            &destination,
            "p-1",
            "https://other.example.com/v1",
            "model-a"
        ),
        "an endpoint edited under the same profile id must be re-approved"
    );
    assert!(
        !approval_destination_matches(&destination, "p-1", "https://api.example.com/v1", "model-b"),
        "a changed model id must be re-approved"
    );
    assert!(
        !approval_destination_matches(&destination, "p-2", "https://api.example.com/v1", "model-a"),
        "the profile id itself is part of the approval"
    );
}

/// The run registry: why a duplicate id must be refused rather than overwrite.
///
/// These exist because the overwrite was invisible: every other test drove one run at a
/// time, so `insert` and "refuse the duplicate" behaved identically. The defect only
/// appears with two runs sharing an id — and then it is a Cancel button that reports
/// success while the answer keeps streaming.
#[test]
fn a_duplicate_request_id_is_refused_not_overwritten() {
    let runs = AiRuns::default();
    let first = runs.register("run-1").expect("first registration succeeds");
    assert!(
        runs.register("run-1").is_none(),
        "a second run with the same id must be refused; overwriting the flag would make \
         the first run uncancellable while its Cancel still reports success"
    );
    // The first run's flag is the one `ai_cancel` reaches, and it still works.
    assert!(runs.cancel("run-1"));
    assert!(
        first.is_cancelled(),
        "the first run must actually observe the cancel"
    );
}

#[test]
fn an_id_is_reusable_once_its_run_finished() {
    // Refusing duplicates must not leak ids: a retry after a completed run is the
    // normal path, and it would be broken if `finish` did not free the slot.
    let runs = AiRuns::default();
    runs.register("run-1").expect("first");
    runs.finish("run-1");
    assert!(
        runs.register("run-1").is_some(),
        "a finished id must be reusable"
    );
}

#[test]
fn cancelling_an_unknown_id_reports_that_it_did_nothing() {
    let runs = AiRuns::default();
    assert!(!runs.cancel("never-registered"));
}

#[test]
fn cancelling_one_run_does_not_trip_another() {
    let runs = AiRuns::default();
    let first = runs.register("run-1").expect("first");
    let second = runs.register("run-2").expect("second");
    assert!(runs.cancel("run-1"));
    assert!(first.is_cancelled());
    assert!(
        !second.is_cancelled(),
        "two docks must not cancel each other"
    );
}

#[test]
fn a_cancel_for_a_finished_run_does_not_trip_the_next_one() {
    // The id is reused after `finish`; a late cancel for the old run must not stop the
    // new one. This is the other half of "refuse duplicates": the registry must not
    // hand a stale flag to a fresh run either.
    let runs = AiRuns::default();
    let first = runs.register("run-1").expect("first");
    runs.finish("run-1");
    assert!(!runs.cancel("run-1"), "the finished run is gone");
    let second = runs.register("run-1").expect("reused");
    assert!(!second.is_cancelled(), "the new run must start uncancelled");
    assert!(!first.is_cancelled());
}

/// What one request the server received looked like.
#[derive(Debug, Clone)]
struct Captured {
    request_line: String,
    headers: Vec<(String, String)>,
    body: String,
}

impl Captured {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }

    fn path(&self) -> &str {
        self.request_line.split_whitespace().nth(1).unwrap_or("")
    }
}

/// A one-shot HTTP server: accepts one connection, answers with `response`, and
/// reports what it received.
///
/// Hand-rolled rather than a framework: the point is to be a *real socket speaking
/// real HTTP* with no library between the test and the assertion, and the bodies here
/// are small enough that chunked parsing would be more code than the thing under test.
fn serve_once(response: String) -> (String, mpsc::Receiver<Captured>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let address = listener.local_addr().expect("addr");
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let Ok((stream, _)) = listener.accept() else {
            return;
        };
        let captured = read_request(&stream);
        let _ = tx.send(captured);
        let mut write = stream;
        // The response is small; a single write is enough for the client to parse,
        // and closing the socket after it is what ends a body without a length.
        let _ = write.write_all(response.as_bytes());
        let _ = write.flush();
    });
    (format!("http://{address}"), rx)
}

fn read_request(stream: &TcpStream) -> Captured {
    let mut reader = BufReader::new(stream);
    let mut request_line = String::new();
    let _ = reader.read_line(&mut request_line);
    let mut headers = Vec::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            break;
        }
        let trimmed = line.trim_end();
        if trimmed.is_empty() {
            break;
        }
        if let Some((name, value)) = trimmed.split_once(':') {
            headers.push((name.trim().to_string(), value.trim().to_string()));
        }
    }
    let length = headers
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, value)| value.parse::<usize>().ok())
        .unwrap_or(0);
    let mut body = vec![0u8; length];
    if length > 0 {
        use std::io::Read as _;
        let _ = reader.read_exact(&mut body);
    }
    Captured {
        request_line,
        headers,
        body: String::from_utf8_lossy(&body).to_string(),
    }
}

fn sse_response(chunks: &[&str]) -> String {
    let mut body = String::new();
    for chunk in chunks {
        body.push_str(&format!(
            "data: {{\"choices\":[{{\"delta\":{{\"content\":{}}}}}]}}\n\n",
            serde_json::to_string(chunk).unwrap()
        ));
    }
    body.push_str("data: [DONE]\n\n");
    format!(
        "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

/// Wrap an already-built SSE body in a complete HTTP response.
fn sse_raw(body: &str) -> String {
    format!(
        "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

/// Serve one SSE body, but write it in pieces at byte boundaries the caller chooses.
///
/// This is what makes a multi-byte UTF-8 character able to straddle two TCP reads,
/// which is the case a per-chunk `from_utf8_lossy` gets wrong. `connection: close` and
/// a short delay between writes keep the pieces from coalescing into one read.
fn serve_split(body: String, split_at: impl Fn(&[u8]) -> Vec<usize>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let address = listener.local_addr().expect("addr");
    let header = format!(
        "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
        body.len()
    );
    let bytes = format!("{header}{body}").into_bytes();
    let boundaries = split_at(&bytes);
    thread::spawn(move || {
        let Ok((mut stream, _)) = listener.accept() else {
            return;
        };
        // Read the request so the client is not blocked writing it.
        let mut reader = BufReader::new(stream.try_clone().expect("clone"));
        let mut line = String::new();
        while reader.read_line(&mut line).unwrap_or(0) > 0 {
            if line.trim_end().is_empty() {
                break;
            }
            line.clear();
        }
        let mut start = 0usize;
        for boundary in boundaries {
            let end = boundary.min(bytes.len());
            if end <= start {
                continue;
            }
            let _ = stream.write_all(&bytes[start..end]);
            let _ = stream.flush();
            start = end;
            // A small gap so each write is its own read on the client side.
            thread::sleep(std::time::Duration::from_millis(15));
        }
        if start < bytes.len() {
            let _ = stream.write_all(&bytes[start..]);
        }
        let _ = stream.flush();
    });
    format!("http://{address}")
}

fn json_response(status: u16, reason: &str, body: &str) -> String {
    format!(
        "HTTP/1.1 {status} {reason}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
        body.len()
    )
}

/// Serve a redirect first, then whatever the client asks for second.
///
/// `serve_once` cannot express a redirect chain: it answers one request and closes. A
/// redirect policy needs the *second* request to observe whether the client followed
/// it at all, so this records every request and answers from a script.
///
/// Returns the endpoint and a channel of the requests that actually arrived. An empty
/// channel after the run means the client refused to follow — which is the assertion
/// the downgrade test needs.
fn serve_redirect_chain(location: &str) -> (String, mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let address = listener.local_addr().expect("addr");
    let (tx, rx) = mpsc::channel();
    let location = location.to_string();
    thread::spawn(move || {
        // First request: answer with the redirect.
        let Ok((stream, _)) = listener.accept() else {
            return;
        };
        let captured = read_request(&stream);
        let _ = tx.send(captured.path().to_string());
        let mut write = stream;
        let _ = write.write_all(
            format!(
                "HTTP/1.1 302 Found\r\nlocation: {location}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
            )
            .as_bytes(),
        );
        let _ = write.flush();
        drop(write);
        // Second request, if the client followed. Answering at all is what tells the
        // test the policy allowed it.
        let Ok((stream, _)) = listener.accept() else {
            return;
        };
        let captured = read_request(&stream);
        let _ = tx.send(captured.path().to_string());
        let mut write = stream;
        let _ = write.write_all(sse_response(&["followed"]).as_bytes());
        let _ = write.flush();
    });
    (format!("http://{address}"), rx)
}

fn request(endpoint: String, overrides: impl FnOnce(&mut RunRequest)) -> RunRequest {
    let mut request = RunRequest {
        endpoint,
        model_id: "test-model".to_string(),
        temperature: None,
        max_output_tokens: 64,
        streaming: true,
        timeout: std::time::Duration::from_secs(10),
        api_key: Some(zeroize::Zeroizing::new("sk-test-key".to_string())),
        action: AiAction::ExplainSelection,
        text: "kubectl get pods".to_string(),
        question: "kubectl get pods".to_string(),
        tools: false,
        tool_result: None,
        reasoning_effort: None,
        applied_reasoning: None,
    };
    overrides(&mut request);
    request
}

/// Run on the current-thread runtime the tests use.
fn block_on<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("runtime")
        .block_on(future)
}

fn collect(request: RunRequest) -> (Vec<AiEvent>, Option<super::AiFailure>) {
    let events = Arc::new(parking_lot::Mutex::new(Vec::new()));
    let sink = Arc::clone(&events);
    let outcome = block_on(transport::run(request, CancelFlag::new(), move |event| {
        sink.lock().push(event)
    }));
    let collected = events.lock().clone();
    (collected, outcome.err())
}

#[test]
fn a_streamed_answer_arrives_chunk_by_chunk_and_completes() {
    let (endpoint, received) = serve_once(sse_response(&["It lists ", "pods."]));
    let (events, failure) = collect(request(endpoint, |_| {}));
    assert!(failure.is_none(), "unexpected failure: {failure:?}");
    assert_eq!(
        events,
        vec![
            AiEvent::Chunk {
                text: "It lists ".into()
            },
            AiEvent::Chunk {
                text: "pods.".into()
            },
            AiEvent::Done,
        ]
    );

    let captured = received.recv().expect("the server saw a request");
    // The fixture endpoint is `http://host:port` with no path, so the adapter appends
    // only `/chat/completions`. The `/v1` spelling is pinned by
    // `the_completions_path_appends_to_the_endpoints_own_path` below.
    assert_eq!(captured.path(), "/chat/completions");
    assert_eq!(
        captured.header("authorization"),
        Some("Bearer sk-test-key"),
        "the key must reach the provider, from the backend"
    );
    let body: serde_json::Value = serde_json::from_str(&captured.body).expect("json body");
    assert_eq!(body["model"], "test-model");
    assert_eq!(body["stream"], true);
    assert_eq!(body["messages"].as_array().unwrap().len(), 2);
    // The untrusted text is in the user message, never the system one.
    assert!(body["messages"][1]["content"]
        .as_str()
        .unwrap()
        .contains("kubectl get pods"));
    assert!(!body["messages"][0]["content"]
        .as_str()
        .unwrap()
        .contains("kubectl get pods"));
    // The key never appears in the body.
    assert!(!captured.body.contains("sk-test-key"));
}

#[test]
fn reasoning_is_announced_before_the_request_and_sent_as_the_provider_field() {
    let (endpoint, received) = serve_once(sse_response(&["OK"]));
    let applied = super::catalog::AppliedReasoning {
        requested: "high".into(),
        applied: "high".into(),
        adapter_field: Some("reasoning_effort".into()),
        budget_tokens: Some(8192),
        fallback: "none".into(),
    };
    let (events, failure) = collect(request(endpoint, |request| {
        request.reasoning_effort = Some("high".into());
        request.applied_reasoning = Some(applied.clone());
    }));
    assert!(failure.is_none(), "unexpected failure: {failure:?}");
    assert_eq!(
        events.first(),
        Some(&AiEvent::Reasoning { reasoning: applied })
    );
    let captured = received.recv().expect("the server saw a request");
    let body: serde_json::Value = serde_json::from_str(&captured.body).expect("json body");
    assert_eq!(body["reasoning_effort"], "high");
}

/// The registered tool is the only one routed, and its arguments are strictly empty.
#[test]
fn the_resource_tool_call_is_recognised_and_nothing_else_is() {
    let full: serde_json::Value = serde_json::from_str(
        r#"{"choices":[{"message":{"tool_calls":[{"id":"call_1","function":{"name":"inspect_server_resource","arguments":"{}"}}]}}]}"#,
    )
    .unwrap();
    let accepted = super::transport::tool_call(&full).unwrap().unwrap();
    assert_eq!(accepted.id, "call_1");
    assert_eq!(accepted.name, "inspect_server_resource");

    for invalid in [
        r#"{"choices":[{"message":{"tool_calls":[{"id":"call_2","function":{"name":"run_shell","arguments":"{}"}}]}}]}"#,
        r#"{"choices":[{"message":{"tool_calls":[{"id":"call_3","function":{"name":"inspect_server_resource","arguments":"{\"host\":\"other\"}"}}]}}]}"#,
        r#"{"choices":[{"message":{"tool_calls":[{"id":"call_4","function":{"name":"inspect_server_resource","arguments":"{"}}]}}]}"#,
        r#"{"choices":[{"message":{"tool_calls":[{"function":{"name":"inspect_server_resource","arguments":"{}"}}]}}]}"#,
        r#"{"choices":[{"message":{"tool_calls":[{"id":"call_no_args","function":{"name":"inspect_server_resource"}}]}}]}"#,
        r#"{"choices":[{"message":{"tool_calls":[{"id":"call_5","function":{"name":"inspect_server_resource","arguments":"{}"}},{"id":"call_6","function":{"name":"inspect_server_resource","arguments":"{}"}}]}}]}"#,
    ] {
        let payload: serde_json::Value = serde_json::from_str(invalid).unwrap();
        let failure = super::transport::tool_call(&payload).unwrap_err();
        assert_eq!(failure.kind, AiFailureKind::BadResponse, "{invalid}");
    }

    let no_call: serde_json::Value =
        serde_json::from_str(r#"{"choices":[{"message":{"content":"plain"}}]}"#).unwrap();
    assert_eq!(super::transport::tool_call(&no_call).unwrap(), None);

    // The transport merges streamed deltas by index before this check. The merged
    // call goes through the same validator as the non-streamed one.
    let merged = vec![
        serde_json::json!({"id": "call_3", "function": {"name": "inspect_server_resource", "arguments": "{}"}}),
    ];
    let streamed = super::transport::streamed_tool_call(&merged)
        .unwrap()
        .unwrap();
    assert_eq!(streamed.id, "call_3");
    assert_eq!(streamed.name, "inspect_server_resource");

    let bad_merged = vec![
        serde_json::json!({"id": "call_7", "function": {"name": "inspect_server_resource", "arguments": "{\"host\":\"other\"}"}}),
    ];
    assert_eq!(
        super::transport::streamed_tool_call(&bad_merged)
            .unwrap_err()
            .kind,
        AiFailureKind::BadResponse
    );

    let two_streamed = vec![
        serde_json::json!({"id": "call_8", "function": {"name": "inspect_server_resource", "arguments": "{}"}}),
        serde_json::json!({"id": "call_9", "function": {"name": "inspect_server_resource", "arguments": "{}"}}),
    ];
    assert_eq!(
        super::transport::streamed_tool_call(&two_streamed)
            .unwrap_err()
            .kind,
        AiFailureKind::BadResponse
    );
}

/// A stream that sends content and then the connection closes without `[DONE]`.
///
/// This is the shape of a provider that dies mid-answer: some tokens arrived, the
/// final sentinel never did. The body declares more bytes than it sends, so the client
/// sees a short read rather than a well-formed end of response.
fn truncated_sse_response(chunks: &[&str]) -> String {
    let mut body = String::new();
    for chunk in chunks {
        body.push_str(&format!(
            "data: {{\"choices\":[{{\"delta\":{{\"content\":{}}}}}]}}\n\n",
            serde_json::to_string(chunk).unwrap()
        ));
    }
    /*
     * No `data: [DONE]`, and the declared length is **exactly** what is sent.
     *
     * The first version declared 64 extra bytes. That produced a passing test for the
     * wrong reason: reqwest itself rejects a body shorter than `content-length`, so the
     * run failed at the transport layer and never reached the code under test. A
     * well-formed response that simply omits the sentinel is the honest simulation of
     * "the provider finished the HTTP response without finishing the answer", and it is
     * the only shape that tests the `[DONE]` logic.
     */
    format!(
        "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
        body.len(),
        body
    )
}

/**
 * A truncated stream must not be reported as a completed answer.
 *
 * ## The defect this pins
 *
 * The loop broke out on `Ok(None)` — the connection closing — and then fell through to
 * `if !saw_content { BadResponse } else { Done }`. So the **only** thing that decided
 * "this answer is complete" was whether *anything* had arrived. A provider that sent
 * three tokens and died produced `Chunk, Chunk, Chunk, Done`, which the UI renders as
 * a finished answer. The user gets a truncated explanation with nothing saying so.
 *
 * `[DONE]` is the protocol's own completion signal and it is the only honest one.
 * Content without it is a stream that stopped, not a stream that finished.
 */
#[test]
fn a_stream_that_stops_without_done_is_not_reported_as_complete() {
    let (endpoint, _received) = serve_once(truncated_sse_response(&["It lists ", "pods"]));
    let (events, failure) = collect(request(endpoint, |_| {}));

    assert!(
        !events.contains(&AiEvent::Done),
        "a stream with no [DONE] was reported as complete; events: {events:?}"
    );
    assert!(
        failure.is_some(),
        "a truncated stream must fail, not complete silently; events: {events:?}"
    );
    // What did arrive is still delivered — the point is not to discard it, it is to
    // say it is unfinished.
    assert!(
        events
            .iter()
            .any(|event| matches!(event, AiEvent::Chunk { text } if text == "It lists ")),
        "the received chunks must still be emitted; events: {events:?}"
    );
}

#[test]
fn a_non_streamed_answer_is_one_chunk_then_done() {
    let (endpoint, _received) = serve_once(json_response(
        200,
        "OK",
        r#"{"choices":[{"message":{"content":"hello"}}]}"#,
    ));
    let (events, failure) = collect(request(endpoint, |request| request.streaming = false));
    assert!(failure.is_none(), "unexpected failure: {failure:?}");
    assert_eq!(
        events,
        vec![
            AiEvent::Chunk {
                text: "hello".into()
            },
            AiEvent::Done
        ]
    );
}

#[test]
fn a_second_pass_non_streamed_tool_call_is_a_bad_response() {
    let (endpoint, _received) = serve_once(json_response(
        200,
        "OK",
        r#"{"choices":[{"message":{"content":"partial","tool_calls":[{"id":"call-x","function":{"name":"inspect_server_resource","arguments":"{}"}}]}}]}"#,
    ));
    let (events, failure) = collect(request(endpoint, |request| {
        request.streaming = false;
        request.tools = false;
        request.tool_result = Some("host: test".to_string());
    }));
    assert_eq!(
        failure
            .expect("a tool call on the explanation pass must fail")
            .kind,
        AiFailureKind::BadResponse
    );
    assert!(
        events
            .iter()
            .all(|event| !matches!(event, AiEvent::ToolCall { .. })),
        "the explanation pass must not route a tool call: {events:?}"
    );
}

#[test]
fn a_second_pass_streamed_tool_call_is_rejected_at_done() {
    let body = [
        "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n",
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call-x\",\"function\":{\"name\":\"inspect_server_resource\",\"arguments\":\"{}\"}}]}}]}\n\n",
        "data: [DONE]\n\n",
    ]
    .concat();
    let (endpoint, _received) = serve_once(sse_raw(&body));
    let (events, failure) = collect(request(endpoint, |request| {
        request.tools = false;
        request.tool_result = Some("host: test".to_string());
    }));
    assert_eq!(
        failure
            .expect("a tool call on the explanation pass must fail")
            .kind,
        AiFailureKind::BadResponse
    );
    assert!(
        events
            .iter()
            .all(|event| !matches!(event, AiEvent::ToolCall { .. })),
        "the explanation pass must not route a tool call: {events:?}"
    );
}

#[test]
fn a_second_pass_streamed_tool_call_is_rejected_without_done() {
    let body = [
        "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n",
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call-x\",\"function\":{\"name\":\"inspect_server_resource\",\"arguments\":\"{}\"}}]}}]}\n\n",
    ]
    .concat();
    let (endpoint, _received) = serve_once(sse_raw(&body));
    let (_events, failure) = collect(request(endpoint, |request| {
        request.tools = false;
        request.tool_result = Some("host: test".to_string());
    }));
    assert_eq!(
        failure
            .expect("a tool call on the explanation pass must fail")
            .kind,
        AiFailureKind::BadResponse
    );
}

#[test]
fn every_rejection_status_maps_onto_its_own_failure_kind() {
    let cases = [
        (401, "Unauthorized", AiFailureKind::Unauthorized),
        (403, "Forbidden", AiFailureKind::Forbidden),
        (429, "Too Many Requests", AiFailureKind::RateLimited),
        (500, "Internal Server Error", AiFailureKind::Offline),
        (503, "Service Unavailable", AiFailureKind::Offline),
        (404, "Not Found", AiFailureKind::BadResponse),
    ];
    for (status, reason, expected) in cases {
        // The body deliberately contains a key-shaped string: it must not reach the
        // failure the UI renders.
        let (endpoint, _received) = serve_once(json_response(
            status,
            reason,
            r#"{"error":"sk-test-key was rejected","echo":"kubectl get pods"}"#,
        ));
        let (events, failure) = collect(request(endpoint, |_| {}));
        let failure = failure.expect("a rejection must be a failure");
        assert_eq!(failure.kind, expected, "status {status}");
        assert!(
            !failure.message.contains("sk-test-key") && !failure.message.contains("kubectl"),
            "the provider body leaked into the message: {}",
            failure.message
        );
        assert!(matches!(
            events.last(),
            Some(AiEvent::Failed { failure: reported }) if reported.kind == expected
        ));
    }
}

#[test]
fn a_rate_limit_carries_retry_after_to_the_ui() {
    let (endpoint, _received) = serve_once(
        "HTTP/1.1 429 Too Many Requests\r\nretry-after: 45\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
            .to_string(),
    );
    let (_, failure) = collect(request(endpoint, |_| {}));
    let failure = failure.expect("429 is a failure");
    assert_eq!(failure.kind, AiFailureKind::RateLimited);
    assert_eq!(failure.retry_after_ms, Some(45_000));
}

#[test]
fn a_stream_that_ends_without_content_is_a_bad_response() {
    // 200 with only keep-alives: reporting this as a completed empty answer would
    // present a broken provider as a model with nothing to say.
    let (endpoint, _received) = serve_once(
        "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: 4\r\nconnection: close\r\n\r\n: ka".to_string(),
    );
    let (_, failure) = collect(request(endpoint, |_| {}));
    assert_eq!(
        failure.expect("empty stream").kind,
        AiFailureKind::BadResponse
    );
}

#[test]
fn an_unreachable_endpoint_is_offline_rather_than_a_panic() {
    // Bind and immediately drop, so the port is almost certainly closed.
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let address = listener.local_addr().expect("addr");
    drop(listener);
    let (_, failure) = collect(request(format!("http://{address}"), |_| {}));
    assert_eq!(failure.expect("refused").kind, AiFailureKind::Offline);
}

#[test]
fn a_request_timeout_is_reported_as_a_timeout() {
    // Accept the connection and never answer: the client's own budget must fire.
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let address = listener.local_addr().expect("addr");
    thread::spawn(move || {
        let stream = listener.accept();
        if let Ok(stream) = stream {
            // Hold the connection open without writing.
            thread::sleep(std::time::Duration::from_secs(5));
            drop(stream);
        }
    });
    let (_, failure) = collect(request(format!("http://{address}"), |request| {
        request.timeout = std::time::Duration::from_millis(300);
    }));
    assert_eq!(failure.expect("timeout").kind, AiFailureKind::Timeout);
}

#[test]
fn a_cancel_stops_the_stream_and_is_reported_as_cancelled() {
    let (endpoint, _received) = serve_once(sse_response(&["a", "b", "c", "d"]));
    let cancel = CancelFlag::new();
    // Trip it before the first chunk arrives: the run must not send anyway.
    cancel.cancel();
    let events = Arc::new(parking_lot::Mutex::new(Vec::new()));
    let sink = Arc::clone(&events);
    let outcome = block_on(transport::run(
        request(endpoint, |_| {}),
        cancel,
        move |event| sink.lock().push(event),
    ));
    let failure = outcome.expect_err("a cancelled run is not a success");
    assert_eq!(failure.kind, AiFailureKind::Cancelled);
    // Nothing was appended: a cancelled run produces no answer.
    assert!(events
        .lock()
        .iter()
        .all(|event| !matches!(event, AiEvent::Chunk { .. })));
}

/// A server that sends headers and one chunk, then holds the socket open.
///
/// The client is blocked inside `response.chunk().await` with nothing arriving — the
/// exact state a cancel has to interrupt. `serve_once` cannot express it: it writes the
/// whole body and closes, so the read never blocks.
fn serve_stalling() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let address = listener.local_addr().expect("addr");
    thread::spawn(move || {
        let Ok((mut stream, _)) = listener.accept() else {
            return;
        };
        let _ = read_request(&stream);
        let body = "data: {\"choices\":[{\"delta\":{\"content\":\"first\"}}]}\n\n";
        let head = format!(
            "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n{:x}\r\n{}\r\n",
            body.len(),
            body
        );
        let _ = stream.write_all(head.as_bytes());
        let _ = stream.flush();
        // Hold the connection without sending the terminating chunk. The read blocks
        // here until the client gives up — which, without a raced cancel, is the full
        // request timeout.
        thread::sleep(std::time::Duration::from_secs(30));
    });
    format!("http://{address}/v1")
}

#[test]
fn a_cancel_interrupts_a_read_that_is_blocked_waiting_for_the_provider() {
    // ## Why the pre-trip test above is not enough
    //
    // `a_cancel_stops_the_stream_and_is_reported_as_cancelled` trips the flag *before*
    // the run starts, which proves the run refuses to send. It says nothing about a
    // cancel issued while the client is parked inside a socket read.
    //
    // A provider that accepts the request and then goes quiet is not hypothetical —
    // a slow model, a half-open connection, a proxy holding the stream. Checking
    // `is_cancelled()` between chunks never fires in that state, so before the
    // `select!` the only exit was the timeout, and Cancel looked broken for its whole
    // duration.
    let endpoint = serve_stalling();
    let cancel = CancelFlag::new();
    let tripper = cancel.clone();

    /*
     * `started` is taken when the transport actually begins, not when this test
     * thread starts competing for a runtime slot. The previous form measured
     * whole-suite CPU starvation: under `cargo test --all-features` the test
     * repeatedly took 3.5–3.8 s before even reaching `run`, while an isolated
     * run completed in 0.21 s. That flaked the gate without exercising a
     * different cancel path.
     */
    let started = std::sync::Arc::new(parking_lot::Mutex::new(None));
    let start_clock = Arc::clone(&started);
    let events = Arc::new(parking_lot::Mutex::new(Vec::new()));
    let sink = Arc::clone(&events);
    let outcome = block_on(async move {
        // Keep the timer on the same current-thread runtime as the transport. A
        // separate OS thread is subject to whole-test-suite CPU starvation, which
        // turned this into a 3.5 s flake without exercising a different cancel path.
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(150)).await;
            tripper.cancel();
        });
        *start_clock.lock() = Some(std::time::Instant::now());
        transport::run(request(endpoint, |_| {}), cancel, move |event| {
            sink.lock().push(event)
        })
        .await
    });
    let elapsed = started.lock().expect("the transport start time").elapsed();

    let failure = outcome.expect_err("a cancelled run is not a success");
    assert_eq!(failure.kind, AiFailureKind::Cancelled);
    // The request timeout is 10 s. A cancel is observable when the run ends far
    // before that clock, not when a busy runner schedules this test thread late.
    // The 3 s bound separated "cancel" from "timeout" but also failed honest runs
    // under whole-suite load. 8 s keeps a real timeout (10 s) out while allowing
    // up to 8 s of scheduler delay around a 150 ms cancel.
    assert!(
        elapsed < std::time::Duration::from_secs(8),
        "the cancel must interrupt the blocked read, not wait for the timeout; took {elapsed:?}"
    );
}

#[test]
fn a_no_key_request_sends_no_authorization_header() {
    // A local model server needs no key, and sending `Bearer ` with an empty value
    // makes some servers reject the request.
    let (endpoint, received) = serve_once(json_response(
        200,
        "OK",
        r#"{"choices":[{"message":{"content":"ok"}}]}"#,
    ));
    let _ = collect(request(endpoint, |request| {
        request.api_key = None;
        request.streaming = false;
    }));
    let captured = received.recv().expect("request");
    assert_eq!(captured.header("authorization"), None);
}

#[test]
fn the_api_key_reaches_the_provider_and_nowhere_else() {
    /*
     * Task G's rule, stated as a test rather than as a comment on a struct field.
     *
     * The key is read in Rust from the vault, wrapped in `Zeroizing`, and sent as a
     * header. Three things must hold, and only the first was covered before:
     *
     *   1. it reaches the provider (a key that is silently dropped is a broken feature)
     *   2. it does not appear in any emitted event — those are what the WebView sees
     *   3. it does not appear in a failure message — those are what gets displayed,
     *      logged, and pasted into bug reports
     *
     * A distinctive value on purpose: a key like `sk-test` could coincide with the
     * words in a message, and then this would pass for the wrong reason.
     */
    const KEY: &str = "sk-distinctive-9f3a2b7c1d4e-do-not-log-me";
    let (endpoint, received) = serve_once(json_response(
        200,
        "OK",
        r#"{"choices":[{"message":{"content":"ok"}}]}"#,
    ));
    let (events, failure) = collect(request(endpoint, |request| {
        request.api_key = Some(zeroize::Zeroizing::new(KEY.to_string()));
        request.streaming = false;
    }));

    let captured = received.recv().expect("request");
    assert_eq!(
        captured.header("authorization"),
        Some(format!("Bearer {KEY}").as_str()),
        "the key must actually be sent, or the rest of this test proves nothing"
    );

    let rendered = format!("{events:?}");
    assert!(
        !rendered.contains(KEY),
        "the API key reached an emitted event, which the WebView receives"
    );
    if let Some(failure) = failure {
        assert!(
            !failure.message.contains(KEY),
            "the API key reached a failure message, which is displayed and logged"
        );
    } else {
        // The run succeeded, so there is no failure to inspect. Assert the successful
        // path is also clean rather than skipping the check silently.
        assert!(
            !rendered.contains("sk-distinctive"),
            "the key's shape reached an event"
        );
    }
}

#[test]
fn a_provider_error_body_does_not_echo_into_the_failure_message() {
    /*
     * A provider that echoes the request's Authorization header into its error body is
     * not hypothetical — proxies and debugging endpoints do it. The failure text is
     * built from `AiFailureKind`, never from the response body, and this pins that:
     * the body below contains the key and a stack of provider internals.
     */
    let (endpoint, _received) = serve_once(json_response(
        500,
        "Internal Server Error",
        r#"{"error":{"message":"upstream rejected Bearer sk-echoed-abc123 at handler.rs:88"}}"#,
    ));
    let (_events, failure) = collect(request(endpoint, |request| {
        request.api_key = Some(zeroize::Zeroizing::new("sk-echoed-abc123".to_string()));
        request.streaming = false;
    }));

    let failure = failure.expect("a 500 must produce a failure");
    assert!(!failure.message.contains("sk-echoed-abc123"));
    assert!(
        !failure.message.contains("handler.rs"),
        "the provider's internals must not reach a user-facing message: {}",
        failure.message
    );
}

#[test]
fn the_endpoint_path_tolerates_a_full_completions_url() {
    let (endpoint, received) = serve_once(json_response(
        200,
        "OK",
        r#"{"choices":[{"message":{"content":"ok"}}]}"#,
    ));
    let full = format!("{endpoint}/v1/chat/completions");
    let _ = collect(request(full, |request| request.streaming = false));
    let captured = received.recv().expect("request");
    // Not `/v1/chat/completions/chat/completions`.
    assert_eq!(captured.path(), "/v1/chat/completions");
}

#[test]
fn a_multibyte_character_split_across_tcp_reads_is_not_corrupted() {
    // The bug this pins: decoding each chunk with `from_utf8_lossy` turns a UTF-8
    // sequence that straddles a read into two replacement characters. The frontend's
    // `TextDecoder({stream: true})` handled it; a naive port does not. The answer here
    // is Chinese, whose code points are three bytes each, so a split lands inside a
    // character easily.
    let answer = "错误：权限不足";
    let body_after_header = sse_response(&[answer]);
    // Split inside the JSON payload's UTF-8, a few bytes after the first delta's `“`
    // would be — found by searching for the answer's bytes so the split is certain to
    // be mid-character rather than at an arbitrary offset.
    let answer_bytes = answer.as_bytes();
    let split_at = |bytes: &[u8]| {
        let position = bytes
            .windows(answer_bytes.len())
            .position(|window| window == answer_bytes)
            .expect("the answer must be in the body");
        // One byte into the first character: `错` is E9 94 99, so this splits it.
        vec![position + 1]
    };
    let endpoint = serve_split(body_after_header, split_at);
    let (events, failure) = collect(request(endpoint, |_| {}));
    assert!(failure.is_none(), "unexpected failure: {failure:?}");
    let text: String = events
        .iter()
        .filter_map(|event| match event {
            AiEvent::Chunk { text } => Some(text.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(text, answer);
    assert!(
        !text.contains('\u{fffd}'),
        "a replacement character means the split corrupted the answer"
    );
}

#[test]
fn the_completions_path_appends_to_the_endpoints_own_path() {
    // A profile saved as `https://host/v1` must reach `/v1/chat/completions`, not
    // `/chat/completions`: the version segment is part of the user's endpoint.
    let (endpoint, received) = serve_once(json_response(
        200,
        "OK",
        r#"{"choices":[{"message":{"content":"ok"}}]}"#,
    ));
    let base = format!("{endpoint}/v1");
    let _ = collect(request(base, |request| request.streaming = false));
    let captured = received.recv().expect("request");
    assert_eq!(captured.path(), "/v1/chat/completions");
}

/// A redirect to plain http must not be followed.
///
/// ## The defect this guards
///
/// `transport.rs` builds the client with
///
/// ```ignore
/// if attempt.previous().len() > 3 { error } else if scheme == "https" { follow } else { error }
/// ```
///
/// The intent is that a 302 cannot downgrade the transport: the user's selected text
/// leaves for a URL the *server* chose, and following a redirect to plain http would
/// make that choice silently. The rule was written and never tested, which is the
/// shape this repository keeps finding — a guard that exists and has no case that
/// would fail if it were deleted.
///
/// The fixture endpoint is `http://127.0.0.1`, so **every** redirect it sends is a
/// downgrade from the policy's point of view and must be refused. That is the correct
/// assertion even though a test cannot easily stand up a TLS server: it tests the rule
/// as written, and the rule is scheme-based.
#[test]
fn a_redirect_to_plain_http_is_not_followed() {
    let (endpoint, seen) = serve_redirect_chain("http://127.0.0.1:1/elsewhere");
    let (events, failure) = collect(request(endpoint, |_| {}));

    // The first request arrived; that is the server the user configured.
    let first = seen
        .recv()
        .expect("the first request must reach the endpoint");
    assert_eq!(first, "/chat/completions");

    // Nothing was sent to the redirect target. The channel is empty and no answer was
    // produced, which together mean the client refused rather than followed.
    assert!(
        seen.try_recv().is_err(),
        "the client followed a redirect away from its https-only rule"
    );
    assert!(
        events.is_empty(),
        "a refused redirect must not produce streamed content: {events:?}"
    );

    /*
     * The failure kind is `offline`, not `bad-response`.
     *
     * `reqwest` surfaces a policy refusal as a request error, and `transport.rs` maps
     * a send error to `offline` — "could not reach the provider". That is the honest
     * description from the user's side: the endpoint they configured did not answer.
     * It is asserted rather than left implicit, because a future refactor that
     * reclassified it as `bad-response` would tell the user their *profile* is wrong
     * when the server is the thing misbehaving.
     */
    let failure = failure.expect("a refused redirect must be reported, not swallowed");
    assert_eq!(failure.kind, AiFailureKind::Offline);
}

/// The same policy must allow a redirect that stays on the same https origin.
///
/// Without this case, "refuse every redirect" would pass the test above and break a
/// provider that legitimately moves `/v1` to `/api/v1`. The rule is *same origin only*,
/// not *never*.
///
/// This cannot be tested over TLS here, so it is asserted against the policy's shape
/// instead: the client builder's closure allows `https` and rejects anything else.
/// Recording the limitation matters — a reader must not think an https redirect was
/// actually exercised.
#[test]
fn the_redirect_policy_allows_https_upward() {
    let source = include_str!("transport.rs");
    let policy = source
        .split("redirect(reqwest::redirect::Policy::custom")
        .nth(1)
        .expect("the redirect policy must be configured on the client");
    assert!(
        policy.contains(r#"attempt.url().scheme() != "https""#),
        "the policy must allow https targets; otherwise a provider that moves its \
         completions path would break while the downgrade rule stayed green"
    );
    assert!(
        policy.contains("same_origin(previous, attempt.url())"),
        "the policy must keep the key and body on the origin the user approved"
    );
    assert!(
        policy.contains("attempt.error("),
        "the policy must reject something; a rule that only follows is no rule"
    );
    // The cap, so a redirect loop ends instead of hanging the run.
    assert!(
        policy.contains("attempt.previous().len() > 3"),
        "a redirect loop must terminate rather than consume the whole request budget"
    );
}

/// A server with a certificate this machine does not trust must be refused.
///
/// ## The defect this guards, and why it needs a real TLS server
///
/// `client()` builds `reqwest::Client` without `danger_accept_invalid_certs`, which
/// means rustls verifies the chain. That is the correct default — and it was **not
/// tested at all**. A one-line `.danger_accept_invalid_certs(true)` added for
/// convenience while debugging a local endpoint would turn every user's API key into
/// something an on-path attacker can collect, and no test would have objected.
///
/// A stubbed `reqwest` cannot check this: the verification happens inside the TLS
/// stack, below anything a mock replaces. So this starts a real `openssl s_server`
/// with a freshly generated self-signed certificate. `curl -k` reaches it (measured:
/// HTTP 200), and `curl` without `-k` does not (measured: connection failure) — the
/// server is genuinely serving TLS with an untrusted chain.
///
/// ## Why the failure kind is `Offline`
///
/// `transport_failure` classifies every non-timeout send error as `Offline`, so a
/// rejected certificate reads as "the endpoint could not be reached". That is a
/// separate question from this test — the assertion here is that the handshake does
/// not succeed, which is the security property. The message quality is noted in
/// `docs/design/terminal-next/16-nightly-task-matrix.md` rather than changed here.
#[test]
fn a_certificate_this_machine_does_not_trust_is_refused() {
    use std::process::{Command, Stdio};

    let dir = std::env::temp_dir().join(format!("ai-tls-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&dir);
    let key = dir.join("key.pem");
    let cert = dir.join("cert.pem");

    let generated = Command::new("openssl")
        .args([
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-keyout",
            key.to_str().expect("key path"),
            "-out",
            cert.to_str().expect("cert path"),
            "-days",
            "1",
            "-nodes",
            "-subj",
            "/CN=127.0.0.1",
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    if !matches!(generated, Ok(status) if status.success()) {
        // No `openssl` on this machine. Reported as a skip with the reason rather than
        // as a pass: "we could not build the fixture" is not "the client verified".
        eprintln!("skipping: openssl is unavailable, so no untrusted certificate can be served");
        return;
    }

    // A port of our own; `s_server` is told to bind it and the client is pointed at it.
    let port = {
        let listener = TcpListener::bind("127.0.0.1:0").expect("reserve a port");
        listener.local_addr().expect("addr").port()
    };

    let mut server = Command::new("openssl")
        .args([
            "s_server",
            "-accept",
            &port.to_string(),
            "-cert",
            cert.to_str().expect("cert"),
            "-key",
            key.to_str().expect("key"),
            "-www",
            "-quiet",
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("start s_server");

    // Wait for the listener rather than sleeping a guessed amount.
    let ready = {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
        let mut ready = false;
        while std::time::Instant::now() < deadline {
            if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
                ready = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        ready
    };

    let outcome = if ready {
        let (events, failure) = collect(request(format!("https://127.0.0.1:{port}"), |_| {}));
        // Nothing may be streamed from a server we cannot trust.
        assert!(
            events.is_empty(),
            "a refused handshake produced streamed content: {events:?}"
        );
        let failure = failure.expect("an untrusted certificate must be reported as a failure");
        Some(failure.kind)
    } else {
        None
    };

    let _ = server.kill();
    let _ = server.wait();
    let _ = std::fs::remove_dir_all(&dir);

    match outcome {
        Some(kind) => {
            /*
             * ## `Offline` specifically, not "any failure"
             *
             * The first version of this test accepted `Offline | Timeout | Cancelled`.
             * Measured against the mutation `.danger_accept_invalid_certs(true)`: the
             * test still **passed** — the handshake succeeded, `s_server -www` answered
             * with HTML instead of an SSE stream, and the run ended as `Timeout` after
             * ten seconds. A certificate check that accepts a broken connection is not
             * a certificate check.
             *
             * rustls refuses the handshake immediately, so the failure is `Offline`
             * ("the send failed"), not `Timeout` ("we waited"). Accepting `Timeout`
             * here would make "the server hung" indistinguishable from "the chain was
             * rejected", and only the second is what this test is about.
             */
            assert_eq!(
                kind,
                AiFailureKind::Offline,
                "an untrusted certificate must fail at the handshake (Offline). A Timeout                  means the connection was accepted and the client waited — i.e. the                  certificate was not verified"
            );
        }
        None => panic!("s_server never accepted a connection, so nothing was tested"),
    }
}
