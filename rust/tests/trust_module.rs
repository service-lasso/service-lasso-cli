#[path = "../src/mutations.rs"]
#[allow(dead_code)]
mod mutations;
#[path = "../src/reads.rs"]
#[allow(dead_code)]
mod reads;
type Result<T> = std::result::Result<T, &'static str>;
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
    responses: Vec<mutations::Result<Value>>,
    calls: Vec<(String, Option<Value>)>,
}
impl Http {
    fn new(responses: Vec<Value>) -> Self {
        Self {
            responses: responses.into_iter().map(Ok).collect(),
            calls: vec![],
        }
    }
    fn with_results(responses: Vec<mutations::Result<Value>>) -> Self {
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
        _: Option<Instant>,
        _: bool,
    ) -> mutations::Result<Value> {
        self.calls.push((path.into(), body.cloned()));
        if self.responses.is_empty() {
            return Err(Error::new("unexpected_request", "Unexpected request."));
        }
        self.responses.remove(0)
    }
}

fn envelope(data: Value) -> Value {
    json!({"contractVersion":"service-lasso-operator.v2","requestId":"request-1","generatedAt":"2030-01-01T00:00:00.000Z","data":data})
}
fn availability() -> Value {
    let grant = json!({"supported":true,"available":true,"reasonCode":null});
    json!({"serviceId":"demo","definitionRevision":"revision-1","capabilities":[{"id":"service_start","availability":grant}],"mutationBindings":[{"actionId":"service_start","expectedRevision":"revision-1","availability":grant}]})
}
fn preview() -> Value {
    json!({"planId":"plan-1","serviceId":"demo","actionId":"service_start","definitionRevision":"revision-1","expectedRevision":"revision-1","confirmation":{"required":true,"id":"confirmation-1","phraseKey":format!("confirm service-start {}","a".repeat(32)),"expiresAt":"2030-01-02T00:00:00.000Z"}})
}
fn accepted() -> Value {
    json!({"kind":"accepted","operation":{"operationId":"operation-fixture-1","actionId":"service_start","serviceId":"demo","targets":["demo"],"status":"running","phase":"phase-1","outcome":null,"correlationId":"correlation-1","createdAt":"2030-01-01T00:00:00.000Z","updatedAt":"2030-01-01T00:00:00.000Z","expiresAt":"2030-01-02T00:00:00.000Z","cancellationSupported":false}})
}
fn parse(words: &[&str]) -> mutations::Result<Command> {
    mutations::parse(
        &words.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
        true,
    )
    .map(|value| value.unwrap())
}

#[test]
fn trust_mutations_require_confirmation_before_any_request() {
    for words in [
        vec!["trust", "approve", "demo"],
        vec!["trust", "approve", "demo", "--auto-approve"],
        vec!["trust", "revoke", "publisher-a"],
        vec![
            "trust",
            "insecure",
            "demo",
            "--execution",
            "on",
            "--reason",
            "test",
        ],
    ] {
        assert_eq!(parse(&words).err().unwrap().code, "confirmation_required");
    }
    let mut http = Http::new(vec![]);
    let mut out = Output::default();
    let e = mutations::execute(
        parse(&["trust", "approve", "demo", "--confirm"]).unwrap(),
        &mut http,
        &mut out,
    )
    .unwrap_err();
    assert_eq!(e.code, "unexpected_request");
    assert_eq!(http.calls[0].0, "/api/v1/trust/services/demo/approve");
    assert_eq!(
        http.calls[0].1.as_ref().unwrap()["approvalMethod"],
        "operator"
    );
}

#[test]
fn trust_approve_auto_flag_sends_auto_approved() {
    let mut http = Http::new(vec![
        json!({"service":{"serviceId":"demo","approvalStatus":"approved","allowInsecureExecution":false,"allowInsecureUpdates":false},"approvalMethod":"auto_approved","auditEvent":{"action":"trust.publisher.auto_approved"}}),
    ]);
    let mut out = Output::default();
    mutations::execute(
        parse(&["trust", "approve", "demo", "--auto-approve", "--confirm"]).unwrap(),
        &mut http,
        &mut out,
    )
    .unwrap();
    assert_eq!(http.calls.len(), 1);
    assert_eq!(http.calls[0].0, "/api/v1/trust/services/demo/approve");
    assert_eq!(
        http.calls[0].1.as_ref().unwrap(),
        &json!({"approvalMethod":"auto_approved"})
    );
    assert_eq!(out.values[0]["service"]["approvalStatus"], "approved");
}

#[test]
fn trust_revoke_and_insecure_send_declared_fields() {
    let mut http = Http::new(vec![
        json!({"publisherId":"publisher-a","revoked":true,"auditEvent":{"action":"trust.publisher.revoked"}}),
        json!({"service":{"serviceId":"demo","approvalStatus":"approved","allowInsecureExecution":true,"allowInsecureUpdates":false},"auditEvent":{"action":"trust.service.insecure_updated"}}),
    ]);
    let mut out = Output::default();
    mutations::execute(
        parse(&["trust", "revoke", "publisher-a", "--confirm"]).unwrap(),
        &mut http,
        &mut out,
    )
    .unwrap();
    assert_eq!(
        http.calls[0].0,
        "/api/v1/trust/publishers/publisher-a/revoke"
    );
    assert_eq!(http.calls[0].1.as_ref().unwrap(), &json!({}));
    mutations::execute(
        parse(&[
            "trust",
            "insecure",
            "demo",
            "--execution",
            "on",
            "--updates",
            "off",
            "--reason",
            "local lab",
            "--confirm",
        ])
        .unwrap(),
        &mut http,
        &mut out,
    )
    .unwrap();
    assert_eq!(http.calls[1].0, "/api/v1/trust/services/demo/insecure");
    assert_eq!(
        http.calls[1].1.as_ref().unwrap(),
        &json!({"reason":"local lab","allowInsecureExecution":true,"allowInsecureUpdates":false})
    );
    assert_eq!(out.values[1]["service"]["allowInsecureExecution"], true);
    let mut only_updates = Http::new(vec![
        json!({"service":{"serviceId":"demo","allowInsecureUpdates":true},"auditEvent":{"action":"trust.service.insecure_updated"}}),
    ]);
    mutations::execute(
        parse(&[
            "trust",
            "insecure",
            "demo",
            "--updates",
            "on",
            "--reason",
            "test",
            "--confirm",
        ])
        .unwrap(),
        &mut only_updates,
        &mut out,
    )
    .unwrap();
    assert_eq!(
        only_updates.calls[0].1.as_ref().unwrap(),
        &json!({"reason":"test","allowInsecureUpdates":true})
    );
    assert_eq!(
        parse(&[
            "trust",
            "insecure",
            "demo",
            "--execution",
            "maybe",
            "--reason",
            "test",
            "--confirm"
        ])
        .err()
        .unwrap()
        .code,
        "invalid_options"
    );
}

#[test]
fn execute_and_run_with_auto_approve_approve_before_lifecycle() {
    let mut execute_http = Http::new(vec![
        json!({"service":{"serviceId":"demo","approvalStatus":"approved","allowInsecureExecution":false,"allowInsecureUpdates":false},"approvalMethod":"auto_approved","auditEvent":{"action":"trust.publisher.auto_approved"}}),
        envelope(accepted()),
    ]);
    let mut out = Output::default();
    mutations::execute(
        parse(&[
            "operator",
            "execute",
            "demo",
            "--plan-id",
            "plan-1",
            "--idempotency-key",
            "key-1",
            "--confirmation-id",
            "confirmation-1",
            "--confirmation-response",
            "phrase",
            "--expected-revision",
            "revision-1",
            "--auto-approve",
            "--confirm",
        ])
        .unwrap(),
        &mut execute_http,
        &mut out,
    )
    .unwrap();
    assert_eq!(
        execute_http.calls[0].0,
        "/api/v1/trust/services/demo/approve"
    );
    assert_eq!(
        execute_http.calls[0].1.as_ref().unwrap()["approvalMethod"],
        "auto_approved"
    );
    assert_eq!(
        execute_http.calls[1].0,
        "/api/operator/v2/services/demo/execute"
    );

    let mut run_http = Http::new(vec![
        json!({"service":{"serviceId":"demo","approvalStatus":"approved","allowInsecureExecution":false,"allowInsecureUpdates":false},"approvalMethod":"auto_approved","auditEvent":{"action":"trust.publisher.auto_approved"}}),
        envelope(availability()),
        envelope(preview()),
        envelope(accepted()),
    ]);
    let mut out = Output::default();
    mutations::execute(
        parse(&[
            "operator",
            "run",
            "demo",
            "service_start",
            "--auto-approve",
            "--confirm",
        ])
        .unwrap(),
        &mut run_http,
        &mut out,
    )
    .unwrap();
    assert_eq!(
        run_http
            .calls
            .iter()
            .map(|call| call.0.as_str())
            .collect::<Vec<_>>(),
        vec![
            "/api/v1/trust/services/demo/approve",
            "/api/operator/v2/services/demo/lifecycle-availability",
            "/api/operator/v2/services/demo/preview",
            "/api/operator/v2/services/demo/execute",
        ]
    );
}

#[test]
fn auto_approval_rejection_aborts_execution_and_awaiting_error_is_preserved() {
    let mut http = Http::with_results(vec![Err(Error::new(
        "certificate_expired",
        "Core rejected the action because the service certificate has expired.",
    ))]);
    let mut out = Output::default();
    let e = mutations::execute(
        parse(&[
            "operator",
            "execute",
            "demo",
            "--plan-id",
            "plan-1",
            "--idempotency-key",
            "key-1",
            "--confirmation-id",
            "confirmation-1",
            "--confirmation-response",
            "phrase",
            "--expected-revision",
            "revision-1",
            "--auto-approve",
            "--confirm",
        ])
        .unwrap(),
        &mut http,
        &mut out,
    )
    .unwrap_err();
    assert_eq!(e.code, "certificate_expired");
    assert_eq!(http.calls.len(), 1);
    assert!(out.values.is_empty());

    let mut http = Http::with_results(vec![Err(Error::new(
        "awaiting_approval",
        "Core requires approval before this action can run.",
    ))]);
    let e = mutations::execute(
        parse(&[
            "operator",
            "execute",
            "demo",
            "--plan-id",
            "plan-1",
            "--idempotency-key",
            "key-1",
            "--confirmation-id",
            "confirmation-1",
            "--confirmation-response",
            "phrase",
            "--expected-revision",
            "revision-1",
            "--confirm",
        ])
        .unwrap(),
        &mut http,
        &mut out,
    )
    .unwrap_err();
    assert_eq!(e.code, "awaiting_approval");
    assert_eq!(http.calls.len(), 1);
}

#[test]
fn register_auto_approve_sets_payload_only_when_requested() {
    let base = [
        "service",
        "register",
        "--repo",
        "owner/repo",
        "--tag",
        "v1",
        "--expected-commit",
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        "--expected-manifest-sha256",
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        "--idempotency-key",
        "registration-key-1",
        "--confirm",
    ];
    let Command::Register { body: manual } = parse(&base).unwrap() else {
        panic!("expected register command");
    };
    assert!(manual.get("autoApprove").is_none());
    let mut words = base.to_vec();
    words.push("--auto-approve");
    let Command::Register { body: automatic } = parse(&words).unwrap() else {
        panic!("expected register command");
    };
    assert_eq!(automatic["autoApprove"], true);
    assert_eq!(automatic["confirm"], true);
}

#[test]
fn trust_read_routes_and_validation_are_registered() {
    for (kind, path) in [
        ("certificates", "/api/v1/trust/certificates"),
        ("services", "/api/v1/trust/services"),
    ] {
        let request = reads::command(&["trust".into(), kind.into()]).unwrap();
        assert_eq!(request.paths, vec![path]);
        assert!(request.strict());
        let data = if kind == "certificates" {
            json!({"certificates":[{"kind":"service","status":"valid","expiresAt":"2031-01-01T00:00:00.000Z","daysUntilExpiry":365,"expiryStatus":"valid"}]})
        } else {
            json!({"services":[{"serviceId":"demo","approvalStatus":"awaiting_approval","certExpiryStatus":"valid","allowInsecureExecution":false,"allowInsecureUpdates":false}]})
        };
        assert_eq!(reads::admit(data.clone(), &request.kind).unwrap(), data);
        assert_eq!(
            reads::admit(json!([{"ok":true}]), &request.kind).unwrap(),
            json!([{"ok":true}])
        );
    }
}
