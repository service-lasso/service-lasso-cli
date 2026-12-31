//! Core-authoritative mutation orchestration; transport is a private adapter.
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    thread,
    time::{Duration, Instant},
};
#[derive(Debug, Clone)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
    pub hint: Option<String>,
}
impl Error {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            hint: None,
        }
    }
}
pub type Result<T> = std::result::Result<T, Error>;
fn invalid() -> Error {
    Error::new(
        "invalid_core_response",
        "Core returned an invalid operator execution response.",
    )
}
fn check(v: bool) -> Result<()> {
    if v { Ok(()) } else { Err(invalid()) }
}
fn text(v: &Value) -> Option<&str> {
    v.as_str()
}
fn opaque(v: &Value) -> bool {
    v.as_str().is_some_and(|s| {
        !s.is_empty()
            && s.len() <= 128
            && s.as_bytes()[0].is_ascii_alphanumeric()
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
    })
}
fn service(s: &str) -> bool {
    let id = s.strip_prefix('@').unwrap_or(s);
    !id.is_empty()
        && id.len() <= 128
        && id.as_bytes()[0].is_ascii_alphanumeric()
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}
fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"._-~!'()*".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}
fn timestamp(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    let normalized = if s.len() == 20 && s.ends_with('Z') {
        format!("{}.000Z", &s[..19])
    } else {
        s.into()
    };
    let b = normalized.as_bytes();
    if b.len() != 24
        || b[4] != b'-'
        || b[7] != b'-'
        || b[10] != b'T'
        || b[13] != b':'
        || b[16] != b':'
        || b[19] != b'.'
        || b[23] != b'Z'
    {
        return None;
    }
    for (i, c) in b.iter().enumerate() {
        if ![4, 7, 10, 13, 16, 19, 23].contains(&i) && !c.is_ascii_digit() {
            return None;
        }
    }
    let n = |a: usize, z: usize| normalized[a..z].parse::<u32>().ok();
    let y = n(0, 4)?;
    let m = n(5, 7)?;
    let d = n(8, 10)?;
    let h = n(11, 13)?;
    let min = n(14, 16)?;
    let sec = n(17, 19)?;
    let days = [
        31,
        if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) {
            29
        } else {
            28
        },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    if !(1..=12).contains(&m)
        || !(1..=days[(m - 1) as usize]).contains(&d)
        || h > 23
        || min > 59
        || sec > 59
    {
        return None;
    }
    Some(normalized)
}
pub trait Transport {
    fn request(
        &mut self,
        path: &str,
        body: Option<&Value>,
        deadline: Option<Instant>,
        accept_conflict: bool,
    ) -> Result<Value>;
}
pub trait Sink {
    fn value(&mut self, value: &Value);
    fn stdout(&mut self, text: &str);
    fn stderr(&mut self, text: &str);
}
fn confirmation() -> Error {
    Error::new(
        "confirmation_required",
        "This action changes a running Core instance. Re-run with --confirm after reviewing the target.",
    )
}
fn unavailable() -> Error {
    Error::new(
        "action_unavailable",
        "Core did not advertise a bound, available action for this service.",
    )
}
fn wait_seconds(wait: bool, timeout: Option<&str>) -> Result<Option<u64>> {
    if !wait && timeout.is_some() {
        return Err(Error::new("invalid_timeout", "--timeout requires --wait."));
    }
    if !wait {
        return Ok(None);
    }
    let Some(s) = timeout else {
        return Ok(Some(60));
    };
    let number = s.parse::<u64>().ok();
    if s.is_empty()
        || s.len() > 3
        || !s.bytes().all(|c| c.is_ascii_digit())
        || !number.is_some_and(|n| (1..=600).contains(&n))
    {
        return Err(Error::new(
            "invalid_timeout",
            "--timeout must be an integer between 1 and 600 seconds.",
        ));
    }
    Ok(number)
}
pub enum Command {
    Preview {
        service: String,
        action: String,
        definition: Option<String>,
        expected: Option<String>,
    },
    Execute {
        service: String,
        body: Value,
        seconds: Option<u64>,
        auto_approve: bool,
    },
    Run {
        service: String,
        action: String,
        seconds: Option<u64>,
        auto_approve: bool,
    },
    Cancel {
        operation: String,
    },
    Register {
        body: Value,
    },
    Remove {
        service: String,
        confirmed: bool,
        timeout: Option<String>,
        json: bool,
    },
    TrustApprove {
        service: String,
        auto_approve: bool,
    },
    TrustRevoke {
        publisher: String,
    },
    TrustInsecure {
        service: String,
        execution: Option<bool>,
        updates: Option<bool>,
        reason: String,
    },
}
pub fn parse(words: &[String], json_mode: bool) -> Result<Option<Command>> {
    if words.len() < 2 {
        return Ok(None);
    }
    let group = words[0].as_str();
    let kind = words[1].as_str();
    if !(group == "operator" && ["preview", "execute", "run", "cancel"].contains(&kind)
        || group == "service" && ["register", "remove"].contains(&kind)
        || group == "trust" && ["approve", "revoke", "insecure"].contains(&kind))
    {
        return Ok(None);
    }
    let allowed: &[&str] = match kind {
        "preview" => &["--definition-revision", "--expected-revision"],
        "execute" => &[
            "--plan-id",
            "--idempotency-key",
            "--confirmation-id",
            "--confirmation-response",
            "--expected-revision",
            "--confirm",
            "--auto-approve",
            "--wait",
            "--timeout",
        ],
        "run" => &["--confirm", "--auto-approve", "--wait", "--timeout"],
        "cancel" => &["--confirm"],
        "register" => &[
            "--repo",
            "--tag",
            "--expected-commit",
            "--expected-manifest-sha256",
            "--idempotency-key",
            "--confirm",
            "--auto-approve",
        ],
        "approve" => &["--confirm", "--auto-approve"],
        "revoke" => &["--confirm"],
        "insecure" => &["--confirm", "--execution", "--updates", "--reason"],
        _ => &["--confirm", "--timeout"],
    };
    let bad = || Error::new("invalid_options", "Invalid command options.");
    let mut flags = BTreeMap::new();
    let mut pos = Vec::new();
    let mut args = words[2..].iter();
    while let Some(s) = args.next() {
        if s.starts_with("--") {
            if !allowed.contains(&s.as_str()) {
                return Err(bad());
            }
            let value = if ["--confirm", "--wait", "--auto-approve"].contains(&s.as_str()) {
                String::new()
            } else {
                args.next().ok_or_else(bad)?.clone()
            };
            flags.insert(s.as_str(), value);
        } else {
            pos.push(s.clone());
        }
    }
    let field = |name: &str| flags.get(name).cloned().ok_or_else(bad);
    let confirmed = flags.contains_key("--confirm");
    let count = match kind {
        "preview" | "run" => 2,
        "register" => 0,
        _ => 1,
    };
    if pos.len() != count {
        return Err(bad());
    }
    if kind != "preview" && kind != "remove" && !confirmed {
        return Err(confirmation());
    }
    let seconds = if matches!(kind, "execute" | "run") {
        wait_seconds(
            flags.contains_key("--wait"),
            flags.get("--timeout").map(String::as_str),
        )?
    } else {
        None
    };
    let command = match kind {
        "preview" => Command::Preview {
            service: pos[0].clone(),
            action: pos[1].clone(),
            definition: flags.get("--definition-revision").cloned(),
            expected: flags.get("--expected-revision").cloned(),
        },
        "execute" => Command::Execute {
            service: pos[0].clone(),
            body: json!({"planId":field("--plan-id")?,"idempotencyKey":field("--idempotency-key")?,"confirmationId":field("--confirmation-id")?,"confirmationResponse":field("--confirmation-response")?,"expectedRevision":field("--expected-revision")?}),
            seconds,
            auto_approve: flags.contains_key("--auto-approve"),
        },
        "run" => Command::Run {
            service: pos[0].clone(),
            action: pos[1].clone(),
            seconds,
            auto_approve: flags.contains_key("--auto-approve"),
        },
        "cancel" => {
            let op = &pos[0];
            if !(8..=200).contains(&op.len())
                || !op
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
            {
                return Err(Error::new(
                    "invalid_operation_id",
                    "Operation id must be an opaque operation identifier.",
                ));
            }
            Command::Cancel {
                operation: op.clone(),
            }
        }
        "register" => {
            let repo = field("--repo")?;
            let tag = field("--tag")?;
            let commit = field("--expected-commit")?;
            let manifest = field("--expected-manifest-sha256")?;
            let key = field("--idempotency-key")?;
            let part = |s: &str| {
                !s.is_empty()
                    && s.bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
            };
            let bits: Vec<&str> = repo.split('/').collect();
            if bits.len() != 2 || !bits.iter().all(|s| part(s)) {
                return Err(Error::new(
                    "invalid_release_reference",
                    "Repository must be an owner/repository release reference.",
                ));
            }
            if tag.is_empty()
                || tag.len() > 128
                || !tag.as_bytes()[0].is_ascii_alphanumeric()
                || !tag
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._/-".contains(&c))
            {
                return Err(Error::new(
                    "invalid_release_reference",
                    "Tag must be a bounded release tag.",
                ));
            }
            let hex = |s: &str, n: usize| {
                s.len() == n
                    && s.bytes()
                        .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
            };
            if !hex(&commit, 40) {
                return Err(Error::new(
                    "invalid_release_reference",
                    "Expected commit must be a lowercase 40-character commit SHA.",
                ));
            }
            if !hex(&manifest, 64) {
                return Err(Error::new(
                    "invalid_release_reference",
                    "Expected manifest SHA-256 must be a lowercase digest.",
                ));
            }
            if !(8..=128).contains(&key.len()) || !opaque(&json!(key)) {
                return Err(Error::new(
                    "invalid_idempotency_key",
                    "Idempotency key must be an opaque 8-128 character key.",
                ));
            }
            let mut body = json!({"repo":repo,"tag":tag,"expectedCommit":commit,"expectedManifestSha256":manifest,"idempotencyKey":key,"confirm":true});
            if flags.contains_key("--auto-approve") {
                body["autoApprove"] = json!(true);
            }
            Command::Register { body }
        }
        "approve" => Command::TrustApprove {
            service: pos[0].clone(),
            auto_approve: flags.contains_key("--auto-approve"),
        },
        "revoke" => {
            let publisher = &pos[0];
            if !service(publisher) {
                return Err(Error::new(
                    "invalid_publisher_id",
                    "Publisher id is required and cannot contain a slash.",
                ));
            }
            Command::TrustRevoke {
                publisher: publisher.clone(),
            }
        }
        "insecure" => {
            let reason = field("--reason")?;
            if reason.trim().is_empty()
                || reason.len() > 512
                || reason.chars().any(char::is_control)
            {
                return Err(Error::new(
                    "invalid_options",
                    "Reason is required and must be bounded text.",
                ));
            }
            let state = |flag: &str| -> Result<Option<bool>> {
                match flags.get(flag) {
                    None => Ok(None),
                    Some(v) if v == "on" => Ok(Some(true)),
                    Some(v) if v == "off" => Ok(Some(false)),
                    Some(_) => Err(Error::new(
                        "invalid_options",
                        format!("{flag} must be on or off."),
                    )),
                }
            };
            Command::TrustInsecure {
                service: pos[0].clone(),
                execution: state("--execution")?,
                updates: state("--updates")?,
                reason: reason.trim().to_string(),
            }
        }
        _ => Command::Remove {
            service: pos[0].clone(),
            confirmed,
            timeout: flags.get("--timeout").cloned(),
            json: json_mode,
        },
    };
    Ok(Some(command))
}
fn operator(
    t: &mut impl Transport,
    path: &str,
    body: Option<&Value>,
    deadline: Option<Instant>,
) -> Result<Value> {
    let v = t.request(&format!("/api/operator/v2{path}"), body, deadline, false)?;
    if !v.is_object()
        || v["contractVersion"] != "service-lasso-operator.v2"
        || !v["requestId"].is_string()
        || !v["generatedAt"].is_string()
        || !v["data"].is_object()
    {
        return Err(Error::new(
            "invalid_core_response",
            "Core returned an invalid operator/v2 response.",
        ));
    }
    Ok(v["data"].clone())
}
fn service_path(id: &str) -> Result<String> {
    if id.is_empty()
        || id.contains('/')
        || id.contains('\\')
        || id.chars().any(char::is_control)
        || matches!(id, "." | "..")
    {
        return Err(Error::new(
            "invalid_service_id",
            "Service id is required and cannot contain a slash.",
        ));
    }
    Ok(format!("/services/{}", encode(id)))
}
fn trust_service_path(id: &str, suffix: &str) -> Result<String> {
    let path = service_path(id)?;
    Ok(format!("/api/v1/trust{path}/{suffix}"))
}
fn approve_service(t: &mut impl Transport, id: &str, auto_approve: bool) -> Result<Value> {
    let body = json!({
        "approvalMethod": if auto_approve { "auto_approved" } else { "operator" }
    });
    t.request(
        &trust_service_path(id, "approve")?,
        Some(&body),
        None,
        false,
    )
}
fn project_operation(v: &Value) -> Result<Value> {
    let p = &v["operation"];
    check(p.is_object())?;
    let target = text(&p["serviceId"]).ok_or_else(invalid)?;
    check(
        opaque(&p["operationId"])
            && opaque(&p["actionId"])
            && service(target)
            && opaque(&p["correlationId"])
            && opaque(&p["phase"])
            && p["cancellationSupported"].is_boolean(),
    )?;
    let targets = p["targets"].as_array().ok_or_else(invalid)?;
    check(
        !targets.is_empty()
            && targets.len() <= 256
            && targets[0] == target
            && targets.iter().all(|s| s.as_str().is_some_and(service))
            && targets
                .iter()
                .filter_map(Value::as_str)
                .collect::<BTreeSet<_>>()
                .len()
                == targets.len(),
    )?;
    let created = timestamp(&p["createdAt"]).ok_or_else(invalid)?;
    let updated = timestamp(&p["updatedAt"]).ok_or_else(invalid)?;
    let expires = timestamp(&p["expiresAt"]).ok_or_else(invalid)?;
    check(updated >= created && expires >= created)?;
    let state = p["status"].as_str().ok_or_else(invalid)?;
    check(if ["queued", "running", "cancelling"].contains(&state) {
        p.get("outcome") == Some(&Value::Null)
    } else {
        [
            "succeeded",
            "failed",
            "cancelled",
            "skipped",
            "unknown_after_crash",
        ]
        .contains(&state)
            && p["outcome"] == state
    })?;
    let mut out = serde_json::Map::new();
    for key in [
        "operationId",
        "actionId",
        "serviceId",
        "targets",
        "status",
        "phase",
        "outcome",
        "correlationId",
        "createdAt",
        "updatedAt",
        "expiresAt",
        "cancellationSupported",
    ] {
        check(p.get(key).is_some())?;
        out.insert(key.into(), p[key].clone());
    }
    Ok(Value::Object(out))
}
fn timeout(id: &str) -> Error {
    let mut e = Error::new(
        "operation_timeout",
        "Timed out waiting for the accepted Core operation.",
    );
    e.hint = Some(format!(
        "Read the original operation with `service-lassoctl operator operation {id}`."
    ));
    e
}
fn wait(t: &mut impl Transport, initial: &Accepted, seconds: u64) -> Result<Value> {
    let first = initial.operation.clone();
    let id = first["operationId"].as_str().unwrap();
    if !(8..=200).contains(&id.len())
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
    {
        return Err(Error::new(
            "invalid_operation_id",
            "Operation id must be an opaque operation identifier.",
        ));
    }
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let mut last = first.clone();
    loop {
        if Instant::now() >= deadline {
            return Err(timeout(id));
        }
        let current = match operator(
            t,
            &format!("/operations/{}", encode(id)),
            None,
            Some(deadline),
        ) {
            Ok(v) => v,
            Err(e) => {
                return Err(if Instant::now() >= deadline {
                    timeout(id)
                } else {
                    e
                });
            }
        };
        if Instant::now() >= deadline {
            return Err(timeout(id));
        }
        let current = project_operation(&current)?;
        for key in ["operationId", "serviceId", "actionId", "correlationId"] {
            check(current[key] == first[key])?;
        }
        check(
            timestamp(&current["updatedAt"]) >= timestamp(&last["updatedAt"])
                && (last["outcome"].is_null() || current["outcome"] == last["outcome"]),
        )?;
        if !current["outcome"].is_null() {
            return Ok(json!({"operation":current}));
        }
        last = current;
        let now = Instant::now();
        if now >= deadline {
            return Err(timeout(id));
        }
        thread::sleep(Duration::from_millis(200).min(deadline - now));
    }
}
pub fn operation_read(v: &Value) -> Result<Value> {
    Ok(json!({"operation":project_operation(v)?}))
}
struct Accepted {
    operation: Value,
}
fn accepted_record(v: &Value, target: &str, action: Option<&str>) -> Result<Accepted> {
    check(v["kind"] == "accepted")?;
    let operation = project_operation(v)?;
    check(operation["serviceId"] == target && action.is_none_or(|a| operation["actionId"] == a))?;
    Ok(Accepted { operation })
}
fn cancel_record(v: &Value, operation: &str) -> Result<Value> {
    check(
        v.is_object()
            && v["operationId"] == operation
            && opaque(&v["actionId"])
            && v["status"]
                .as_str()
                .is_some_and(|s| ["requested", "unsupported", "too_late"].contains(&s)),
    )?;
    Ok(json!({"operationId":v["operationId"],"actionId":v["actionId"],"status":v["status"]}))
}
fn emit_execution(
    t: &mut impl Transport,
    sink: &mut impl Sink,
    accepted: Value,
    seconds: Option<u64>,
    target: &str,
    action: Option<&str>,
) -> Result<()> {
    let accepted = accepted_record(&accepted, target, action)?;
    let Some(seconds) = seconds else {
        sink.value(&json!({"kind":"accepted","operation":accepted.operation}));
        return Ok(());
    };
    let result = wait(t, &accepted, seconds)?;
    sink.value(&result);
    let status = result["operation"]["outcome"].as_str().unwrap();
    if !["succeeded", "skipped"].contains(&status) {
        return Err(Error::new(
            "operation_unsuccessful",
            format!("Core operation ended with {status}."),
        ));
    }
    Ok(())
}
fn fresh_key() -> Result<String> {
    let mut bytes = [0u8; 16];
    getrandom::getrandom(&mut bytes).map_err(|_| {
        Error::new(
            "secure_random_unavailable",
            "Could not create an operation identity.",
        )
    })?;
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    let h = bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..]
    ))
}
fn one_entry<'a>(v: &'a Value, key: &str, id: &str) -> Result<&'a Value> {
    let a = v.as_array().ok_or_else(unavailable)?;
    check(a.iter().all(Value::is_object))?;
    let found = a.iter().filter(|v| v[key] == id).collect::<Vec<_>>();
    if found.len() != 1 {
        return Err(unavailable());
    }
    Ok(found[0])
}
fn validate_availability(v: &Value) -> Result<()> {
    let m = v.as_object().ok_or_else(invalid)?;
    check(
        m.len() == 3
            && m.contains_key("supported")
            && m.contains_key("available")
            && m.contains_key("reasonCode")
            && v["supported"].is_boolean()
            && v["available"].is_boolean(),
    )?;
    let reasons = [
        "authentication_required",
        "permission_denied",
        "confirmation_required",
        "binding_stale",
        "revision_conflict",
        "source_unavailable",
        "source_corrupt",
        "dependency_blocked",
        "ownership_unknown",
        "storage_unavailable",
        "no_mutation_required",
        "service_running",
        "service_protected",
        "service_has_dependents",
        "platform_unsupported",
    ];
    check(if v["available"] == true {
        v["supported"] == true && v["reasonCode"].is_null()
    } else if v["supported"] == true {
        v["reasonCode"]
            .as_str()
            .is_some_and(|s| reasons.contains(&s))
    } else {
        v["reasonCode"] == "unsupported_capability"
    })
}
fn grant(v: &Value) -> Result<bool> {
    check(v.is_object())?;
    Ok(v["supported"] == true && v["available"] == true)
}
fn bind_preview(
    v: &Value,
    target: &str,
    action: &str,
    definition: &Value,
    expected: &Value,
    prefix: &str,
) -> Result<()> {
    check(
        v.is_object()
            && v["serviceId"] == target
            && v["actionId"] == action
            && v["definitionRevision"] == *definition
            && v["expectedRevision"] == *expected
            && opaque(&v["planId"]),
    )?;
    let c = &v["confirmation"];
    if c["required"] != true {
        return Err(Error::new(
            "action_unavailable",
            "Core did not issue a confirmation for this action.",
        ));
    }
    let phrase = c["phraseKey"].as_str().ok_or_else(invalid)?;
    let suffix = phrase.strip_prefix(prefix).ok_or_else(invalid)?;
    check(
        opaque(&c["id"])
            && suffix.len() == 32
            && suffix
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            && timestamp(&c["expiresAt"]).is_some(),
    )
}
fn removal_form(v: &Value, target: &str) -> Result<()> {
    let keys = [
        "serviceId",
        "definitionRevision",
        "generation",
        "categories",
        "availability",
        "expectedRevision",
    ];
    let m = v.as_object().ok_or_else(invalid)?;
    check(
        m.len() == keys.len()
            && keys.iter().all(|k| m.contains_key(*k))
            && v["serviceId"] == target
            && opaque(&v["definitionRevision"])
            && opaque(&v["generation"]),
    )?;
    validate_availability(&v["availability"])?;
    check(if v["availability"]["available"] == true {
        opaque(&v["expectedRevision"])
    } else {
        v["expectedRevision"].is_null()
    })?;
    let categories = v["categories"].as_array().ok_or_else(invalid)?;
    let mut seen = BTreeSet::new();
    check(categories.len() == 6)?;
    for r in categories {
        let code = r["code"].as_str().ok_or_else(invalid)?;
        check(
            r.as_object().is_some_and(|m| m.len() == 2)
                && [
                    "runtime_artifacts",
                    "config",
                    "userdata",
                    "backups",
                    "logs",
                    "private_recovery",
                ]
                .contains(&code)
                && seen.insert(code)
                && r["disposition"]
                    .as_str()
                    .is_some_and(|d| ["unknown", "retain", "eligible_remove"].contains(&d))
                && (code == "runtime_artifacts" || r["disposition"] != "eligible_remove"),
        )?;
    }
    Ok(())
}
fn public_preview(
    v: &Value,
    target: &str,
    action: &str,
    definition: &Value,
    expected: &Value,
) -> Result<Value> {
    check(
        v.is_object()
            && v["serviceId"] == target
            && v["actionId"] == action
            && v["definitionRevision"] == *definition
            && v["expectedRevision"] == *expected
            && opaque(&v["planId"])
            && opaque(&v["definitionRevision"])
            && opaque(&v["expectedRevision"]),
    )?;
    for key in ["generation", "modelEpoch"] {
        check(v.get(key).is_none_or(opaque))?;
    }
    if let Some(targets) = v.get("targets") {
        let a = targets.as_array().ok_or_else(invalid)?;
        check(a.len() <= 256 && a.iter().all(|v| v.as_str().is_some_and(service)))?;
    }
    if let Some(effects) = v.get("effects") {
        let a = effects.as_array().ok_or_else(invalid)?;
        check(
            a.len() <= 256
                && a.iter().all(|v| {
                    v.as_str().is_some_and(|s| {
                        !s.is_empty() && s.len() <= 512 && !s.chars().any(char::is_control)
                    })
                }),
        )?;
    }
    if let Some(expiry) = v.get("expiresAt") {
        check(timestamp(expiry).is_some())?;
    }
    let c = &v["confirmation"];
    check(c.is_object() && c["required"].is_boolean())?;
    if c["required"] == true {
        bind_preview(
            v,
            target,
            action,
            definition,
            expected,
            &format!("confirm {} ", action.replace('_', "-")),
        )?;
    } else {
        check(
            c.get("id").is_none_or(|v| v.is_null() || opaque(v))
                && c.get("phraseKey").is_none_or(Value::is_null)
                && c.get("expiresAt")
                    .is_none_or(|v| v.is_null() || timestamp(v).is_some()),
        )?;
    }
    let mut out = v.clone();
    out.as_object_mut().unwrap().retain(|k, _| {
        [
            "planId",
            "serviceId",
            "actionId",
            "definitionRevision",
            "expectedRevision",
            "generation",
            "modelEpoch",
            "targets",
            "effects",
            "availability",
            "confirmation",
            "expiresAt",
        ]
        .contains(&k.as_str())
    });
    out["confirmation"]
        .as_object_mut()
        .unwrap()
        .retain(|k, _| ["required", "id", "phraseKey", "expiresAt"].contains(&k.as_str()));
    if let Some(a) = out.get_mut("availability") {
        let m = a.as_object_mut().ok_or_else(invalid)?;
        m.retain(|k, _| ["supported", "available", "reasonCode"].contains(&k.as_str()));
        validate_availability(a)?;
    }
    Ok(out)
}
pub fn registration_read(v: &Value) -> Result<Value> {
    let p = &v["operation"];
    let invalid = || {
        Error::new(
            "invalid_core_response",
            "Core returned an invalid service-registration operation response.",
        )
    };
    if !p.is_object() {
        return Err(invalid());
    }
    for k in [
        "id",
        "actorId",
        "repo",
        "tag",
        "sourceCommit",
        "serviceId",
        "createdAt",
    ] {
        if !p[k].is_string() {
            return Err(invalid());
        }
    }
    if p["kind"] != "service_registration"
        || !p["status"]
            .as_str()
            .is_some_and(|s| ["completed", "conflict", "unknown"].contains(&s))
        || !p["replayed"].is_boolean()
    {
        return Err(invalid());
    }
    for k in ["version", "completedAt", "errorCode"] {
        if p.get(k).is_none() || !p[k].is_null() && !p[k].is_string() {
            return Err(invalid());
        }
    }
    let mut public = p.clone();
    public.as_object_mut().unwrap().retain(|k, _| {
        [
            "id",
            "kind",
            "status",
            "replayed",
            "actorId",
            "repo",
            "tag",
            "sourceCommit",
            "serviceId",
            "version",
            "createdAt",
            "completedAt",
            "errorCode",
        ]
        .contains(&k.as_str())
    });
    Ok(public)
}
pub fn execute(command: Command, t: &mut impl Transport, sink: &mut impl Sink) -> Result<()> {
    match command {
        Command::Preview {
            service,
            action,
            definition,
            expected,
        } => {
            let path = service_path(&service)?;
            let availability = operator(t, &format!("{path}/lifecycle-availability"), None, None)?;
            let revision = availability["definitionRevision"].as_str().ok_or_else(|| {
                Error::new(
                    "action_unavailable",
                    "Core did not return a bound definition revision.",
                )
            })?;
            let body = json!({"actionId":action,"definitionRevision":definition.as_deref().unwrap_or(revision),"expectedRevision":expected.as_deref().unwrap_or(revision),"input":{}});
            let preview = operator(t, &format!("{path}/preview"), Some(&body), None)?;
            sink.value(&public_preview(
                &preview,
                &service,
                &action,
                &body["definitionRevision"],
                &body["expectedRevision"],
            )?);
        }
        Command::Execute {
            service,
            body,
            seconds,
            auto_approve,
        } => {
            let path = service_path(&service)?;
            if auto_approve {
                approve_service(t, &service, true)?;
            }
            let accepted = operator(t, &format!("{path}/execute"), Some(&body), None)?;
            emit_execution(t, sink, accepted, seconds, &service, None)?;
        }
        Command::Run {
            service: target,
            action,
            seconds,
            auto_approve,
        } => {
            if !service(&target) || !opaque(&json!(action)) {
                return Err(Error::new(
                    "invalid_operator_action",
                    "Enter a valid service identifier and operator action.",
                ));
            }
            let path = service_path(&target)?;
            if auto_approve {
                approve_service(t, &target, true)?;
            }
            let a = operator(t, &format!("{path}/lifecycle-availability"), None, None)?;
            let cap = one_entry(&a["capabilities"], "id", &action)?;
            let bind = one_entry(&a["mutationBindings"], "actionId", &action)?;
            if a["serviceId"] != target
                || !opaque(&a["definitionRevision"])
                || !grant(&cap["availability"])?
                || !grant(&bind["availability"])?
                || bind["expectedRevision"] != a["definitionRevision"]
            {
                return Err(unavailable());
            }
            let preview = operator(
                t,
                &format!("{path}/preview"),
                Some(
                    &json!({"actionId":action,"definitionRevision":a["definitionRevision"],"expectedRevision":a["definitionRevision"],"input":{}}),
                ),
                None,
            )?;
            bind_preview(
                &preview,
                &target,
                &action,
                &a["definitionRevision"],
                &a["definitionRevision"],
                &format!("confirm {} ", action.replace('_', "-")),
            )?;
            sink.stderr(&format!(
                "Core confirmation authorized for {action} on {target}.\n"
            ));
            let body = json!({"planId":preview["planId"],"idempotencyKey":fresh_key()?,"expectedRevision":preview["expectedRevision"],"confirmationId":preview["confirmation"]["id"],"confirmationResponse":preview["confirmation"]["phraseKey"]});
            let accepted = operator(t, &format!("{path}/execute"), Some(&body), None)?;
            emit_execution(t, sink, accepted, seconds, &target, Some(&action))?;
        }
        Command::Cancel { operation } => {
            let value = operator(
                t,
                &format!("/operations/{operation}/cancel"),
                Some(&json!({})),
                None,
            )?;
            sink.value(&cancel_record(&value, &operation)?);
        }
        Command::Register { body } => {
            let v = t.request(
                "/api/runtime/actions/importService",
                Some(&body),
                None,
                true,
            )?;
            sink.value(&registration_read(&v)?);
        }
        Command::Remove {
            service: target,
            confirmed,
            timeout,
            json: json_mode,
        } => {
            let path = service_path(&target)?;
            let form = operator(t, &format!("{path}/removal-form"), None, None)?;
            removal_form(&form, &target)?;
            if form["availability"]["available"] != true || !opaque(&form["expectedRevision"]) {
                if json_mode {
                    sink.value(&form);
                }
                let reason = form["availability"]["reasonCode"]
                    .as_str()
                    .unwrap_or("source_unavailable");
                let safe = [
                    "authentication_required",
                    "permission_denied",
                    "unsupported_capability",
                    "confirmation_required",
                    "binding_stale",
                    "revision_conflict",
                    "source_unavailable",
                    "source_corrupt",
                    "dependency_blocked",
                    "ownership_unknown",
                    "storage_unavailable",
                    "no_mutation_required",
                    "service_running",
                    "service_protected",
                    "service_has_dependents",
                    "platform_unsupported",
                ];
                check(safe.contains(&reason))?;
                return Err(Error::new(
                    "service_removal_unavailable",
                    format!("Service removal is unavailable: {reason}."),
                ));
            }
            if !confirmed {
                return Err(confirmation());
            }
            let seconds = wait_seconds(true, timeout.as_deref())?.unwrap();
            let preview = operator(
                t,
                &format!("{path}/preview"),
                Some(
                    &json!({"actionId":"service_remove_retain_data","definitionRevision":form["definitionRevision"],"expectedRevision":form["expectedRevision"],"input":{"retainData":true}}),
                ),
                None,
            )?;
            bind_preview(
                &preview,
                &target,
                "service_remove_retain_data",
                &form["definitionRevision"],
                &form["expectedRevision"],
                "confirm service-remove-retain-data ",
            )?;
            check(
                preview.get("generation").is_none_or(opaque)
                    && timestamp(&preview["expiresAt"]).is_some(),
            )?;
            let effects = preview["effects"].as_array().ok_or_else(invalid)?;
            check(
                effects
                    .iter()
                    .all(|s| s.as_str().is_some_and(|s| !s.is_empty())),
            )?;
            let mut safe_preview = json!({"planId":preview["planId"],"actionId":"service_remove_retain_data","expectedRevision":form["expectedRevision"]});
            if let Some(g) = preview.get("generation") {
                safe_preview["generation"] = g.clone();
            }
            safe_preview["effects"] = preview["effects"].clone();
            safe_preview["confirmation"] =
                json!({"required":true,"expiresAt":preview["confirmation"]["expiresAt"]});
            safe_preview["expiresAt"] = preview["expiresAt"].clone();
            if !json_mode {
                let categories = form["categories"].as_array().unwrap();
                let names = |disposition: &str| {
                    let parts = categories
                        .iter()
                        .filter(|r| r["disposition"] == disposition)
                        .map(|r| r["code"].as_str().unwrap())
                        .collect::<Vec<_>>();
                    if parts.is_empty() {
                        "none".into()
                    } else {
                        parts.join(", ")
                    }
                };
                sink.stdout(&format!(
                    "Removal preview for {target}:\n  removed: {}\n  retained: {}\n  effects: {}\n",
                    names("eligible_remove"),
                    names("retain"),
                    effects
                        .iter()
                        .map(|s| s.as_str().unwrap())
                        .collect::<Vec<_>>()
                        .join(", ")
                ));
            }
            let accepted = operator(
                t,
                &format!("{path}/execute"),
                Some(
                    &json!({"actionId":"service_remove_retain_data","planId":preview["planId"],"expectedRevision":form["expectedRevision"],"confirmationId":preview["confirmation"]["id"],"confirmationResponse":preview["confirmation"]["phraseKey"],"idempotencyKey":fresh_key()?,"confirm":true}),
                ),
                None,
            )?;
            let accepted = accepted_record(&accepted, &target, Some("service_remove_retain_data"))?;
            let result = wait(t, &accepted, seconds)?;
            if json_mode {
                sink.value(&json!({"serviceId":form["serviceId"],"categories":form["categories"],"preview":safe_preview,"operation":result["operation"]}));
            } else {
                sink.value(&result);
            }
            let status = result["operation"]["outcome"].as_str().unwrap();
            if !["succeeded", "skipped"].contains(&status) {
                return Err(Error::new(
                    "operation_unsuccessful",
                    format!("Core operation ended with {status}."),
                ));
            }
        }
        Command::TrustApprove {
            service,
            auto_approve,
        } => {
            let value = approve_service(t, &service, auto_approve)?;
            sink.value(&value);
        }
        Command::TrustRevoke { publisher } => {
            let value = t.request(
                &format!("/api/v1/trust/publishers/{}/revoke", encode(&publisher)),
                Some(&json!({})),
                None,
                false,
            )?;
            sink.value(&value);
        }
        Command::TrustInsecure {
            service,
            execution,
            updates,
            reason,
        } => {
            let mut body = serde_json::Map::new();
            body.insert("reason".into(), json!(reason));
            if let Some(value) = execution {
                body.insert("allowInsecureExecution".into(), json!(value));
            }
            if let Some(value) = updates {
                body.insert("allowInsecureUpdates".into(), json!(value));
            }
            let value = t.request(
                &trust_service_path(&service, "insecure")?,
                Some(&Value::Object(body)),
                None,
                false,
            )?;
            sink.value(&value);
        }
    }
    Ok(())
}
