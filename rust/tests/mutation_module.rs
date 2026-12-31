//! Independent staging proof; final HTTP/entrypoint parity follows #111 landing.
#[path = "../src/mutations.rs"]
#[allow(dead_code)]
mod mutations;
use mutations::{Command, Error, Sink, Transport};
use serde_json::{Value, json};
use std::time::Instant;
#[derive(Default)]
struct Output {
    values: Vec<Value>,
    stdout: String,
    stderr: String,
}
impl Sink for Output {
    fn value(&mut self, v: &Value) {
        self.values.push(v.clone());
    }
    fn stdout(&mut self, s: &str) {
        self.stdout.push_str(s);
    }
    fn stderr(&mut self, s: &str) {
        self.stderr.push_str(s);
    }
}
struct Http {
    responses: Vec<Value>,
    calls: Vec<(String, Option<Value>, bool)>,
}
impl Http {
    fn new(responses: Vec<Value>) -> Self {
        Self {
            responses,
            calls: vec![],
        }
    }
}
impl Transport for Http {
    fn request(
        &mut self,
        path: &str,
        body: Option<&Value>,
        deadline: Option<Instant>,
        _: bool,
    ) -> mutations::Result<Value> {
        self.calls
            .push((path.into(), body.cloned(), deadline.is_some()));
        if self.responses.is_empty() {
            return Err(Error::new("unexpected_request", "Unexpected request."));
        }
        Ok(self.responses.remove(0))
    }
}
fn envelope(data: Value) -> Value {
    json!({"contractVersion":"service-lasso-operator.v2","requestId":"request-1","generatedAt":"2030-01-01T00:00:00.000Z","data":data})
}
fn command(words: &[&str]) -> Command {
    mutations::parse(
        &words.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
        true,
    )
    .unwrap()
    .unwrap()
}
fn availability() -> Value {
    let grant = json!({"supported":true,"available":true,"reasonCode":null});
    json!({"serviceId":"demo","definitionRevision":"revision-1","capabilities":[{"id":"service_start","availability":grant}],"mutationBindings":[{"actionId":"service_start","expectedRevision":"revision-1","availability":grant}]})
}
fn preview() -> Value {
    json!({"planId":"plan-1","serviceId":"demo","actionId":"service_start","definitionRevision":"revision-1","expectedRevision":"revision-1","confirmation":{"required":true,"id":"confirmation-1","phraseKey":format!("confirm service-start {}","a".repeat(32)),"expiresAt":"2030-01-02T00:00:00.000Z"},"PRIVATE_INPUT":"do-not-project"})
}
fn operation(status: &str) -> Value {
    json!({"operation":{"operationId":"operation-fixture-1","actionId":"service_start","serviceId":"demo","targets":["demo"],"status":status,"phase":"phase-1","outcome":if status=="running"{Value::Null}else{json!(status)},"correlationId":"correlation-1","createdAt":"2030-01-01T00:00:00.000Z","updatedAt":"2030-01-01T00:00:00.000Z","expiresAt":"2030-01-02T00:00:00.000Z","cancellationSupported":false,"private":"do-not-project"}})
}
fn accepted(status: &str) -> Value {
    json!({"kind":"accepted","operation":operation(status)["operation"]})
}
#[test]
fn missing_confirmation_and_invalid_timeout_are_local() {
    for words in [
        vec!["operator", "run", "demo", "service_start"],
        vec!["operator", "cancel", "operation-1234"],
        vec!["service", "register"],
    ] {
        let e = mutations::parse(
            &words.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
            true,
        )
        .err()
        .unwrap();
        assert_eq!(e.code, "confirmation_required");
    }
    let words = [
        "operator",
        "run",
        "demo",
        "service_start",
        "--confirm",
        "--timeout",
        "1",
    ];
    assert_eq!(
        mutations::parse(
            &words.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
            true
        )
        .err()
        .unwrap()
        .code,
        "invalid_timeout"
    );
}
#[test]
fn one_step_rejects_stale_binding_before_preview_or_effect() {
    let mut a = availability();
    a["mutationBindings"][0]["expectedRevision"] = json!("stale");
    let mut http = Http::new(vec![envelope(a)]);
    let mut out = Output::default();
    let e = mutations::execute(
        command(&["operator", "run", "demo", "service_start", "--confirm"]),
        &mut http,
        &mut out,
    )
    .unwrap_err();
    assert_eq!(e.code, "action_unavailable");
    assert_eq!(http.calls.len(), 1);
    assert!(out.values.is_empty());
}
#[test]
fn one_step_uses_bound_phrase_once_and_fresh_native_key() {
    let accepted = json!({"kind":"accepted","operation":operation("running")["operation"]});
    let mut http = Http::new(vec![
        envelope(availability()),
        envelope(preview()),
        envelope(accepted.clone()),
    ]);
    let mut out = Output::default();
    mutations::execute(
        command(&["operator", "run", "demo", "service_start", "--confirm"]),
        &mut http,
        &mut out,
    )
    .unwrap();
    assert_eq!(http.calls.len(), 3);
    let body = http.calls[2].1.as_ref().unwrap();
    assert_eq!(
        body["confirmationResponse"],
        preview()["confirmation"]["phraseKey"]
    );
    let key = body["idempotencyKey"].as_str().unwrap();
    assert_eq!(key.len(), 36);
    assert_eq!(&key[14..15], "4");
    assert!(matches!(&key[19..20], "8" | "9" | "a" | "b"));
    assert!(
        !out.stderr.contains("confirmation-1") && !out.stderr.contains("confirm service-start")
    );
    assert_eq!(out.values[0]["kind"], accepted["kind"]);
    assert!(out.values[0]["operation"].get("private").is_none());
}
#[test]
fn explicit_preview_projects_only_validated_public_fields() {
    let mut http = Http::new(vec![envelope(availability()), envelope(preview())]);
    let mut out = Output::default();
    mutations::execute(
        command(&["operator", "preview", "demo", "service_start"]),
        &mut http,
        &mut out,
    )
    .unwrap();
    assert!(out.values[0].get("PRIVATE_INPUT").is_none());
    assert_eq!(
        out.values[0]["confirmation"]["phraseKey"],
        preview()["confirmation"]["phraseKey"]
    );
    assert!(http.calls.iter().all(|c| !c.0.ends_with("/execute")));
}
#[test]
fn bounded_wait_polls_only_original_identity_and_projects_terminal_record() {
    let mut http = Http::new(vec![
        envelope(accepted("running")),
        envelope(operation("running")),
        envelope(operation("succeeded")),
    ]);
    let mut out = Output::default();
    let cmd = Command::Execute {
        service: "demo".into(),
        body: json!({"planId":"original","idempotencyKey":"original-key"}),
        seconds: Some(1),
        auto_approve: false,
    };
    mutations::execute(cmd, &mut http, &mut out).unwrap();
    assert_eq!(http.calls.iter().filter(|c| c.1.is_some()).count(), 1);
    assert_eq!(http.calls[1].0, http.calls[2].0);
    assert!(http.calls[1].2 && http.calls[2].2);
    assert!(out.values[0]["operation"].get("private").is_none());
    assert_eq!(out.values[0]["operation"]["outcome"], "succeeded");
}
#[test]
fn wrong_operation_correlation_fails_without_resubmission() {
    let mut changed = operation("succeeded");
    changed["operation"]["correlationId"] = json!("foreign");
    let mut http = Http::new(vec![envelope(accepted("running")), envelope(changed)]);
    let mut out = Output::default();
    let e = mutations::execute(
        Command::Execute {
            service: "demo".into(),
            body: json!({}),
            seconds: Some(1),
            auto_approve: false,
        },
        &mut http,
        &mut out,
    )
    .unwrap_err();
    assert_eq!(e.code, "invalid_core_response");
    assert_eq!(http.calls.len(), 2);
    assert!(out.values.is_empty());
}

#[test]
fn malformed_capability_and_contradictory_removal_availability_never_dispatch() {
    let mut a = availability();
    a["capabilities"].as_array_mut().unwrap().push(Value::Null);
    let mut http = Http::new(vec![envelope(a)]);
    let mut out = Output::default();
    assert_eq!(
        mutations::execute(
            command(&["operator", "run", "demo", "service_start", "--confirm"]),
            &mut http,
            &mut out
        )
        .unwrap_err()
        .code,
        "invalid_core_response"
    );
    assert_eq!(http.calls.len(), 1);
    let categories = [
        "runtime_artifacts",
        "config",
        "userdata",
        "backups",
        "logs",
        "private_recovery",
    ]
    .map(|code| json!({"code":code,"disposition":"retain"}));
    let form = json!({"serviceId":"demo","definitionRevision":"revision-1","generation":"generation-1","categories":categories,"availability":{"supported":false,"available":true,"reasonCode":"permission_denied"},"expectedRevision":"revision-1"});
    let mut http = Http::new(vec![envelope(form)]);
    assert_eq!(
        mutations::execute(
            command(&["service", "remove", "demo", "--confirm"]),
            &mut http,
            &mut out
        )
        .unwrap_err()
        .code,
        "invalid_core_response"
    );
    assert_eq!(http.calls.len(), 1);
    assert!(out.values.is_empty());
}
#[test]
fn unknown_terminal_is_reported_without_any_resubmission() {
    let mut http = Http::new(vec![
        envelope(accepted("running")),
        envelope(operation("unknown_after_crash")),
    ]);
    let mut out = Output::default();
    let e = mutations::execute(
        Command::Execute {
            service: "demo".into(),
            body: json!({"idempotencyKey":"original"}),
            seconds: Some(1),
            auto_approve: false,
        },
        &mut http,
        &mut out,
    )
    .unwrap_err();
    assert_eq!(e.code, "operation_unsuccessful");
    assert_eq!(out.values[0]["operation"]["outcome"], "unknown_after_crash");
    assert_eq!(http.calls.len(), 2);
    assert_eq!(http.calls.iter().filter(|c| c.1.is_some()).count(), 1);
}

#[test]
fn initial_execute_receipt_is_admitted_before_output_or_poll() {
    for seconds in [None, Some(1)] {
        for wrong_kind in [false, true] {
            let mut response = accepted("running");
            if wrong_kind {
                response["kind"] = json!("other");
            } else {
                response["operation"]["serviceId"] = json!("foreign");
                response["operation"]["targets"] = json!(["foreign"]);
            }
            let mut http = Http::new(vec![envelope(response)]);
            let mut out = Output::default();
            let error = mutations::execute(
                Command::Execute {
                    service: "demo".into(),
                    body: json!({"idempotencyKey":"original"}),
                    seconds,
                    auto_approve: false,
                },
                &mut http,
                &mut out,
            )
            .unwrap_err();
            assert_eq!(error.code, "invalid_core_response");
            assert_eq!(http.calls.len(), 1);
            assert!(out.values.is_empty());
        }
    }
}
#[test]
fn known_run_action_is_bound_in_initial_receipt_before_poll() {
    for seconds in [None, Some(1)] {
        let mut swapped = accepted("running");
        swapped["operation"]["actionId"] = json!("service_stop");
        let mut http = Http::new(vec![
            envelope(availability()),
            envelope(preview()),
            envelope(swapped),
        ]);
        let mut out = Output::default();
        let error = mutations::execute(
            Command::Run {
                service: "demo".into(),
                action: "service_start".into(),
                seconds,
                auto_approve: false,
            },
            &mut http,
            &mut out,
        )
        .unwrap_err();
        assert_eq!(error.code, "invalid_core_response");
        assert_eq!(http.calls.len(), 3);
        assert!(out.values.is_empty());
        assert!(
            !http
                .calls
                .iter()
                .any(|c| c.0.starts_with("/api/operator/v2/operations/"))
        );
    }
}
