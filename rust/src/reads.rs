//! Node operator/v2 read contracts, kept closed before any machine output.
use crate::Result;
use serde::{
    Deserialize, Deserializer,
    de::{self, MapAccess, SeqAccess, Visitor},
};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, BTreeSet},
    fmt,
};
const BAD: &str = "invalid_core_response";
const INPUT: &str = "invalid_operator_selection";
const MAX: f64 = 9007199254740991.0;
fn check(v: bool) -> Result<()> {
    if v { Ok(()) } else { Err(BAD) }
}
fn exact(v: &Value, keys: &[&str], optional: &[&str]) -> Result<()> {
    check(v.as_object().is_some_and(|m| {
        keys.iter().all(|k| m.contains_key(*k))
            && m.keys()
                .all(|k| keys.contains(&k.as_str()) || optional.contains(&k.as_str()))
    }))
}
fn list(v: &Value, max: usize) -> Result<&[Value]> {
    let a = v.as_array().ok_or(BAD)?;
    check(a.len() <= max)?;
    Ok(a)
}
fn one(v: &Value, allowed: &[&str]) -> bool {
    v.as_str().is_some_and(|s| allowed.contains(&s))
}
fn integer(v: &Value, min: f64, max: f64) -> bool {
    v.as_f64()
        .is_some_and(|n| n.is_finite() && n.fract() == 0.0 && n >= min && n <= max)
}
fn nullable_int(v: &Value) -> bool {
    v.is_null() || integer(v, 0.0, MAX)
}
pub fn text(v: &str, max: usize) -> bool {
    v.len() <= max
        && !v
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
}
fn txt(v: &Value, max: usize) -> bool {
    v.as_str().is_some_and(|s| text(s, max))
}
fn id(v: &Value) -> bool {
    v.as_str().is_some_and(|s| !s.is_empty() && text(s, 128))
}
fn nullable_id(v: &Value) -> bool {
    v.is_null() || id(v)
}
pub fn service(s: &str) -> bool {
    if s.is_empty() || !text(s, 128) || s.ends_with('.') {
        return false;
    }
    let s = s.strip_prefix('@').unwrap_or(s);
    let b = s.as_bytes();
    if b.is_empty()
        || !b[0].is_ascii_alphanumeric()
        || !b
            .iter()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(c))
    {
        return false;
    }
    let stem = s.split('.').next().unwrap().to_ascii_uppercase();
    !matches!(
        stem.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}
fn sid(v: &Value) -> bool {
    v.as_str().is_some_and(service)
}
fn time(v: &Value) -> Option<i64> {
    let s = v.as_str()?;
    let b = s.as_bytes();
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
    let n = |a: usize, z: usize| s[a..z].parse::<i64>().ok();
    let y = n(0, 4)?;
    let m = n(5, 7)?;
    let d = n(8, 10)?;
    let h = n(11, 13)?;
    let min = n(14, 16)?;
    let sec = n(17, 19)?;
    let ms = n(20, 23)?;
    let leap = |y: i64| y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let months = [
        31,
        if leap(y) { 29 } else { 28 },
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
        || !(1..=months[(m - 1) as usize]).contains(&d)
        || h > 23
        || min > 59
        || sec > 59
    {
        return None;
    }
    let prior_leaps = if y == 0 {
        0
    } else {
        (y - 1) / 4 - (y - 1) / 100 + (y - 1) / 400 + 1
    };
    let days = y * 365 + prior_leaps + months[..(m - 1) as usize].iter().sum::<i64>() + d - 1;
    Some((((days * 24 + h) * 60 + min) * 60 + sec) * 1000 + ms)
}
fn strings(v: &Value, max: usize, allowed: Option<&[&str]>) -> Result<()> {
    let rows = list(v, max)?;
    let mut seen = BTreeSet::new();
    for s in rows {
        check(id(s) && allowed.is_none_or(|a| one(s, a)) && seen.insert(s.as_str().unwrap_or("")))?;
    }
    Ok(())
}
const REASONS: &[&str] = &[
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
const SCOPES: &[&str] = &[
    "service-lasso:read",
    "service-lasso:logs:read",
    "service-lasso:audit:read",
    "service-lasso:lifecycle:write",
    "service-lasso:config:write",
    "service-lasso:update:write",
    "service-lasso:runtime:admin",
];
const CAPS: &[&str] = &[
    "read_overview",
    "read_detail",
    "read_graph",
    "read_variables",
    "read_endpoints",
    "read_health_history",
    "read_inbox",
    "read_queue",
    "read_audit",
    "read_logs",
    "config_patch",
    "setup_step_run",
    "declared_action_run",
    "update_check",
    "update_download",
    "update_install",
    "service_start",
    "service_stop",
    "service_restart",
    "service_install",
    "service_configure",
    "service_remove_retain_data",
    "inbox_mark_read",
    "inbox_set_visibility",
    "queue_acknowledge",
    "queue_defer",
    "queue_plan_execute",
    "service_meta_read",
    "service_meta_patch",
    "service_reload",
];
fn availability(v: &Value) -> Result<()> {
    exact(v, &["supported", "available", "reasonCode"], &[])?;
    check(v["supported"].is_boolean() && v["available"].is_boolean())?;
    check(if v["available"] == true {
        v["supported"] == true && v["reasonCode"].is_null()
    } else if v["supported"] == true {
        one(&v["reasonCode"], REASONS)
    } else {
        v["reasonCode"] == "unsupported_capability"
    })
}
fn revision(v: &Value) -> Result<()> {
    availability(&v["availability"])?;
    check(if v["availability"]["available"] == true {
        id(&v["expectedRevision"])
    } else {
        v["expectedRevision"].is_null()
    })
}

struct Json(Value);
impl<'de> Deserialize<'de> for Json {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Json;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("bounded operator JSON")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> std::result::Result<Json, A::Error> {
                let mut m = serde_json::Map::new();
                while let Some(k) = a.next_key::<String>()? {
                    if k.len() > 128 || m.contains_key(&k) {
                        return Err(de::Error::custom("invalid keys"));
                    }
                    m.insert(k, a.next_value::<Json>()?.0);
                }
                Ok(Json(Value::Object(m)))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> std::result::Result<Json, A::Error> {
                let mut v = Vec::new();
                while let Some(x) = a.next_element::<Json>()? {
                    v.push(x.0);
                }
                Ok(Json(Value::Array(v)))
            }
            fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<Json, E> {
                if v.len() > 32768 {
                    return Err(E::custom("invalid string"));
                }
                Ok(Json(v.into()))
            }
            fn visit_bool<E: de::Error>(self, v: bool) -> std::result::Result<Json, E> {
                Ok(Json(v.into()))
            }
            fn visit_i64<E: de::Error>(self, v: i64) -> std::result::Result<Json, E> {
                if (v as f64).abs() > MAX {
                    return Err(E::custom("unsafe number"));
                }
                Ok(Json(v.into()))
            }
            fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<Json, E> {
                if v as f64 > MAX {
                    return Err(E::custom("unsafe number"));
                }
                Ok(Json(v.into()))
            }
            fn visit_f64<E: de::Error>(self, v: f64) -> std::result::Result<Json, E> {
                if !v.is_finite() || v.abs() > MAX {
                    return Err(E::custom("unsafe number"));
                }
                Ok(Json(if v.fract() == 0.0 {
                    (v as i64).into()
                } else {
                    json!(v)
                }))
            }
            fn visit_unit<E: de::Error>(self) -> std::result::Result<Json, E> {
                Ok(Json(Value::Null))
            }
        }
        d.deserialize_any(V)
    }
}
fn shape(v: &Value, depth: usize, count: &mut usize) -> Result<()> {
    *count += 1;
    check(depth <= 16 && *count <= 8192)?;
    match v {
        Value::Array(a) => {
            for x in a {
                shape(x, depth + 1, count)?
            }
        }
        Value::Object(m) => {
            for x in m.values() {
                shape(x, depth + 1, count)?
            }
        }
        _ => (),
    }
    Ok(())
}
pub fn parse_json(raw: &[u8]) -> Result<Value> {
    check(raw.len() <= 262144)?;
    let mut d = serde_json::Deserializer::from_slice(raw);
    let v = Json::deserialize(&mut d).map_err(|_| BAD)?.0;
    d.end().map_err(|_| BAD)?;
    shape(&v, 1, &mut 0)?;
    Ok(v)
}

pub enum Kind {
    Raw {
        envelope: bool,
    },
    Inspect,
    Logs {
        service: String,
        limit: usize,
    },
    Form {
        service: String,
        kind: String,
    },
    Graph {
        limit: usize,
    },
    Stack {
        ids: Vec<String>,
    },
    Samples {
        ids: Vec<String>,
    },
    Page {
        kind: String,
        limit: usize,
        service: Option<String>,
    },
    Registration,
    Trust,
}
pub struct Request {
    pub paths: Vec<String>,
    pub kind: Kind,
}
impl Request {
    pub fn strict(&self) -> bool {
        !matches!(
            self.kind,
            Kind::Raw { .. } | Kind::Inspect | Kind::Registration
        )
    }
}
pub fn encode(id: &str) -> String {
    id.bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"._-~!'()*".contains(&b) {
                (b as char).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect()
}
fn request(path: String, kind: Kind) -> Request {
    Request {
        paths: vec![path],
        kind,
    }
}
fn query(pairs: Vec<(&str, String)>) -> String {
    let mut u = reqwest::Url::parse("http://selection.invalid").unwrap();
    u.query_pairs_mut().extend_pairs(pairs);
    u.query().unwrap_or("").into()
}
pub fn command(words: &[String]) -> Result<Request> {
    let w: Vec<&str> = words.iter().map(String::as_str).collect();
    match w.as_slice() {
        ["instance", "status"] => {
            return Ok(request("/api/health".into(), Kind::Raw { envelope: false }));
        }
        ["instance", "inspect"] => {
            return Ok(Request {
                paths: vec![
                    "/api/health".into(),
                    "/api/runtime/instance".into(),
                    "/api/runtime/capabilities".into(),
                ],
                kind: Kind::Inspect,
            });
        }
        ["operator", "discovery"] => {
            return Ok(request(
                "/api/operator/v2/discovery".into(),
                Kind::Raw { envelope: true },
            ));
        }
        ["operator", "services"] | ["service", "list"] => {
            return Ok(request(
                "/api/operator/v2/services".into(),
                Kind::Raw { envelope: true },
            ));
        }
        ["operator", kind @ ("detail" | "availability"), s] => {
            if s.is_empty()
                || s.len() > 200
                || matches!(*s, "." | "..")
                || s.chars().any(|c| c.is_control() || c == '/' || c == '\\')
            {
                return Err("invalid_service_id");
            }
            return Ok(request(
                format!(
                    "/api/operator/v2/services/{}{}",
                    encode(s),
                    if *kind == "availability" {
                        "/lifecycle-availability"
                    } else {
                        ""
                    }
                ),
                Kind::Raw { envelope: true },
            ));
        }
        ["operator", "operation", s] => {
            if !(8..=200).contains(&s.len())
                || !s
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c))
            {
                return Err("invalid_operation_id");
            }
            return Ok(request(
                format!("/api/operator/v2/operations/{s}"),
                Kind::Raw { envelope: true },
            ));
        }
        ["trust", "certificates"] | ["trust", "services"] => {
            return Ok(request(
                if w[1] == "certificates" {
                    "/api/v1/trust/certificates".into()
                } else {
                    "/api/v1/trust/services".into()
                },
                Kind::Trust,
            ));
        }
        ["service", "operation", s] => {
            if s.len() != 36
                || !s.starts_with("sro_")
                || !s[4..]
                    .bytes()
                    .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
            {
                return Err("invalid_operation_id");
            }
            return Ok(request(
                format!("/api/operator/operations/{s}"),
                Kind::Registration,
            ));
        }
        _ => (),
    }
    if w.len() < 2
        || w[0] != "operator"
        || ![
            "logs",
            "forms",
            "graph",
            "stack-runtime",
            "health-samples",
            "inbox",
            "queue",
            "audit",
        ]
        .contains(&w[1])
    {
        return Err("unknown_command");
    }
    let kind = w[1];
    let allowed: &[&str] = match kind {
        "logs" => &["--limit", "--cursor", "--stream", "--search"],
        "graph" => &["--limit", "--cursor"],
        "inbox" | "queue" => &["--limit", "--cursor", "--service", "--filter"],
        "audit" => &["--limit", "--cursor", "--service", "--filter", "--action"],
        _ => &[],
    };
    let mut flags = BTreeMap::new();
    let mut pos = Vec::new();
    let mut args = w[2..].iter();
    while let Some(s) = args.next() {
        if s.starts_with("--") {
            if !allowed.contains(s) {
                return Err(INPUT);
            }
            flags.insert(*s, *args.next().ok_or(INPUT)?);
        } else {
            pos.push((*s).to_string());
        }
    }
    let mut pairs = Vec::new();
    let mut limit = if kind == "logs" {
        25
    } else if kind == "graph" {
        10
    } else {
        25
    };
    if matches!(kind, "logs" | "graph" | "inbox" | "queue" | "audit") {
        if let Some(s) = flags.get("--limit") {
            if s.is_empty() || s.starts_with('0') || !s.bytes().all(|c| c.is_ascii_digit()) {
                return Err(INPUT);
            }
            limit = s.parse().map_err(|_| INPUT)?;
        }
        let max = if kind == "logs" {
            50
        } else if kind == "graph" {
            10
        } else {
            25
        };
        if limit == 0 || limit > max {
            return Err(INPUT);
        }
        pairs.push(("limit", limit.to_string()));
        if let Some(c) = flags.get("--cursor") {
            if !id(&json!(c)) {
                return Err(INPUT);
            }
            pairs.push(("cursor", c.to_string()));
        }
    }
    let path = "/api/operator/v2";
    match kind {
        "logs" => {
            if pos.len() != 1 || !service(&pos[0]) {
                return Err(INPUT);
            }
            let stream = flags.get("--stream").copied().unwrap_or("combined");
            if !["combined", "stdout", "stderr", "declared"].contains(&stream) {
                return Err(INPUT);
            }
            pairs.push(("stream", stream.into()));
            if let Some(s) = flags.get("--search") {
                if !text(s, 256) {
                    return Err(INPUT);
                }
                if !s.is_empty() {
                    pairs.push(("search", s.to_string()));
                }
            }
            Ok(request(
                format!("{path}/services/{}/logs?{}", encode(&pos[0]), query(pairs)),
                Kind::Logs {
                    service: pos[0].clone(),
                    limit,
                },
            ))
        }
        "forms" => {
            if pos.len() != 2
                || !service(&pos[0])
                || !["config", "setup", "action", "update", "removal"].contains(&pos[1].as_str())
            {
                return Err(INPUT);
            }
            Ok(request(
                format!("{path}/services/{}/{}-form", encode(&pos[0]), pos[1]),
                Kind::Form {
                    service: pos[0].clone(),
                    kind: pos[1].clone(),
                },
            ))
        }
        "graph" => {
            if !pos.is_empty() {
                return Err(INPUT);
            }
            Ok(request(
                format!("{path}/graph?{}", query(pairs)),
                Kind::Graph { limit },
            ))
        }
        "stack-runtime" | "health-samples" => {
            if pos.len() > 25
                || kind == "health-samples" && pos.is_empty()
                || pos.iter().any(|s| !service(s))
                || pos.iter().collect::<BTreeSet<_>>().len() != pos.len()
            {
                return Err(INPUT);
            }
            for s in &pos {
                pairs.push(("serviceId", s.clone()));
            }
            let q = if pairs.is_empty() {
                String::new()
            } else {
                format!("?{}", query(pairs))
            };
            Ok(request(
                format!(
                    "{path}/{}{q}",
                    if kind == "stack-runtime" {
                        "stack-runtime"
                    } else {
                        "health-check-samples"
                    }
                ),
                if kind == "stack-runtime" {
                    Kind::Stack { ids: pos }
                } else {
                    Kind::Samples { ids: pos }
                },
            ))
        }
        _ => {
            if !pos.is_empty() {
                return Err(INPUT);
            }
            let selected = flags.get("--service").map(|s| s.to_string());
            if let Some(s) = &selected {
                if !service(s) {
                    return Err(INPUT);
                }
                pairs.push(("serviceId", s.clone()));
            }
            let allowed = match kind {
                "inbox" => &[
                    "all", "unread", "updates", "system", "workflow", "service", "errors", "hidden",
                ][..],
                "queue" => &["all", "open", "acknowledged", "deferred"][..],
                _ => &["all", "success", "failure", "denied", "skipped"][..],
            };
            let filter = flags
                .get("--filter")
                .copied()
                .unwrap_or(if kind == "queue" { "open" } else { "all" });
            if !allowed.contains(&filter) {
                return Err(INPUT);
            }
            pairs.push((
                if kind == "inbox" { "filter" } else { "status" },
                filter.into(),
            ));
            if let Some(action) = flags.get("--action") {
                if !id(&json!(action)) {
                    return Err(INPUT);
                }
                pairs.push(("action", action.to_string()));
            }
            Ok(request(
                format!("{path}/{kind}?{}", query(pairs)),
                Kind::Page {
                    kind: kind.into(),
                    limit,
                    service: selected,
                },
            ))
        }
    }
}
fn page(v: &Value, limit: usize) -> Result<&[Value]> {
    exact(
        v,
        &[
            "snapshotId",
            "sourceRevision",
            "rows",
            "nextCursor",
            "expiresAt",
            "truncated",
        ],
        &[],
    )?;
    check(
        id(&v["snapshotId"])
            && id(&v["sourceRevision"])
            && nullable_id(&v["nextCursor"])
            && time(&v["expiresAt"]).is_some()
            && v["truncated"].is_boolean(),
    )?;
    list(&v["rows"], limit)
}
fn field(v: &Value) -> Result<()> {
    exact(
        v,
        &[
            "selector",
            "type",
            "value",
            "constraints",
            "readonly",
            "availability",
        ],
        &[],
    )?;
    check(id(&v["selector"]) && v["readonly"].is_boolean())?;
    availability(&v["availability"])?;
    check(v["availability"]["available"] == true || v["value"].is_null())?;
    let c = &v["constraints"];
    let value = &v["value"];
    match v["type"].as_str() {
        Some("boolean") => {
            exact(c, &[], &[])?;
            check(value.is_null() || value.is_boolean())
        }
        Some("integer") => {
            exact(c, &["minimum", "maximum"], &[])?;
            check(
                integer(&c["minimum"], -MAX, MAX)
                    && integer(&c["maximum"], -MAX, MAX)
                    && c["minimum"].as_f64() <= c["maximum"].as_f64(),
            )?;
            check(
                value.is_null()
                    || integer(
                        value,
                        c["minimum"].as_f64().unwrap(),
                        c["maximum"].as_f64().unwrap(),
                    ),
            )
        }
        Some("string") => {
            exact(c, &["maxBytes"], &[])?;
            check(integer(&c["maxBytes"], 1.0, 4096.0))?;
            check(value.is_null() || txt(value, c["maxBytes"].as_f64().unwrap() as usize))
        }
        Some("enum") => {
            exact(c, &["values"], &[])?;
            strings(&c["values"], 128, None)?;
            check(
                !c["values"].as_array().unwrap().is_empty()
                    && (value.is_null()
                        || value.is_string() && c["values"].as_array().unwrap().contains(value)),
            )
        }
        _ => Err(BAD),
    }
}
fn form(v: &Value, kind: &str, service: &str) -> Result<()> {
    let extra: &[&str] = match kind {
        "config" => &["modelEpoch", "fields", "catalogs"],
        "setup" => &["steps"],
        "action" => &["actions"],
        "update" => &[
            "mode",
            "runningService",
            "candidateId",
            "checkStatus",
            "expectedRevision",
        ],
        "removal" => &["generation", "categories", "expectedRevision"],
        _ => return Err(BAD),
    };
    let mut keys = vec!["serviceId", "definitionRevision", "availability"];
    keys.extend(extra);
    exact(v, &keys, &[])?;
    check(v["serviceId"] == service && id(&v["definitionRevision"]))?;
    availability(&v["availability"])?;
    match kind {
        "config" => {
            check(id(&v["modelEpoch"]))?;
            let mut seen = BTreeSet::new();
            for f in list(&v["fields"], 128)? {
                field(f)?;
                check(seen.insert(f["selector"].as_str().unwrap()))?;
            }
            list(&v["catalogs"], 0)?;
        }
        "setup" => {
            let mut seen = BTreeSet::new();
            for s in list(&v["steps"], 128)? {
                exact(
                    s,
                    &[
                        "stepId",
                        "description",
                        "rerun",
                        "definitionRevision",
                        "inputFields",
                        "status",
                        "availability",
                        "expectedRevision",
                    ],
                    &[],
                )?;
                check(
                    id(&s["stepId"])
                        && seen.insert(s["stepId"].as_str().unwrap_or(""))
                        && txt(&s["description"], 1024)
                        && one(&s["rerun"], &["manual", "ifMissing", "always", "ifChanged"])
                        && id(&s["definitionRevision"])
                        && (s["status"].is_null()
                            || one(&s["status"], &["succeeded", "failed", "timeout", "skipped"])),
                )?;
                list(&s["inputFields"], 0)?;
                revision(s)?;
            }
        }
        "action" => {
            let mut seen = BTreeSet::new();
            for a in list(&v["actions"], 128)? {
                exact(
                    a,
                    &[
                        "actionId",
                        "description",
                        "definitionRevision",
                        "payloadPolicy",
                        "inputFields",
                        "payloadReferences",
                        "requiredProfile",
                        "requiredScopes",
                        "declaredPermission",
                        "availability",
                        "expectedRevision",
                    ],
                    &[],
                )?;
                check(
                    id(&a["actionId"])
                        && seen.insert(a["actionId"].as_str().unwrap_or(""))
                        && txt(&a["description"], 1024)
                        && id(&a["definitionRevision"])
                        && one(
                            &a["requiredProfile"],
                            &["observer", "operator", "maintainer", "administrator"],
                        )
                        && txt(&a["declaredPermission"], 128),
                )?;
                strings(&a["requiredScopes"], 7, Some(SCOPES))?;
                revision(a)?;
                let p = &a["payloadPolicy"];
                exact(p, &["inline", "references", "allowMixed", "required"], &[])?;
                check(
                    p.as_object().unwrap().values().all(Value::is_boolean)
                        && (p["allowMixed"] != true
                            || p["inline"] == true && p["references"] == true)
                        && (p["required"] != true
                            || p["inline"] == true
                            || p["references"] == true)
                        && a["inputFields"].is_null(),
                )?;
                for r in list(&a["payloadReferences"], 128)? {
                    exact(r, &["payloadRef", "label", "availability"], &[])?;
                    check(nullable_id(&r["payloadRef"]) && txt(&r["label"], 256))?;
                    availability(&r["availability"])?;
                }
            }
        }
        "update" => {
            check(
                one(&v["mode"], &["disabled", "notify", "download", "install"])
                    && one(
                        &v["runningService"],
                        &["skip", "require-stopped", "stop-start", "restart"],
                    )
                    && nullable_id(&v["candidateId"])
                    && one(
                        &v["checkStatus"],
                        &[
                            "not_checked",
                            "latest",
                            "update_available",
                            "pinned",
                            "unavailable",
                            "check_failed",
                        ],
                    ),
            )?;
            revision(v)?;
        }
        "removal" => {
            check(id(&v["generation"]))?;
            let a = list(&v["categories"], 6)?;
            check(a.len() == 6)?;
            let mut seen = BTreeSet::new();
            for c in a {
                exact(c, &["code", "disposition"], &[])?;
                check(
                    one(
                        &c["code"],
                        &[
                            "runtime_artifacts",
                            "config",
                            "userdata",
                            "backups",
                            "logs",
                            "private_recovery",
                        ],
                    ) && seen.insert(c["code"].as_str().unwrap_or(""))
                        && one(&c["disposition"], &["unknown", "retain", "eligible_remove"])
                        && (c["code"] == "runtime_artifacts"
                            || c["disposition"] != "eligible_remove"),
                )?;
            }
            revision(v)?;
        }
        _ => return Err(BAD),
    }
    Ok(())
}
fn stack(v: &Value, ids: &[String], samples: bool) -> Result<()> {
    exact(
        v,
        if samples {
            &["observedAt", "windowSeconds", "rows"]
        } else {
            &[
                "observedAt",
                "coreUptimeMs",
                "activeOperations",
                "rows",
                "incidents",
            ]
        },
        &[],
    )?;
    let observed = time(&v["observedAt"]).ok_or(BAD)?;
    if samples {
        check(v["windowSeconds"] == 900)?;
    } else {
        check(nullable_int(&v["coreUptimeMs"]))?;
        if !v["activeOperations"].is_null() {
            let a = &v["activeOperations"];
            exact(a, &["scope", "count"], &[])?;
            check(a["scope"] == "workspace" && integer(&a["count"], 0.0, MAX))?;
        }
    }
    let rows = list(&v["rows"], 25)?;
    check(rows.len() == ids.len())?;
    let mut seen = BTreeSet::new();
    for r in rows {
        exact(
            r,
            if samples {
                &["serviceId", "state", "samples"]
            } else {
                &["serviceId", "uptimeMs", "restartCount"]
            },
            if samples { &[] } else { &["stackIntent"] },
        )?;
        let s = r["serviceId"].as_str().ok_or(BAD)?;
        check(ids.iter().any(|x| x == s) && seen.insert(s))?;
        if samples {
            check(one(&r["state"], &["configured", "not_configured"]))?;
            let a = list(&r["samples"], 60)?;
            check(r["state"] != "not_configured" || a.is_empty())?;
            let mut prior = observed - 900000;
            for p in a {
                exact(p, &["at", "passed", "durationMs"], &[])?;
                let at = time(&p["at"]).ok_or(BAD)?;
                check(
                    at >= prior
                        && at <= observed
                        && p["passed"].is_boolean()
                        && integer(&p["durationMs"], 0.0, MAX),
                )?;
                prior = at;
            }
        } else {
            check(
                nullable_int(&r["uptimeMs"])
                    && nullable_int(&r["restartCount"])
                    && r.get("stackIntent").is_none_or(|v| {
                        one(
                            v,
                            &[
                                "expected",
                                "gated",
                                "optional",
                                "disabled",
                                "unsupported",
                                "prepared",
                                "unprepared",
                            ],
                        )
                    }),
            )?;
        }
    }
    if !samples && !v["incidents"].is_null() {
        let mut prior = observed;
        for i in list(&v["incidents"], 12)? {
            exact(i, &["at", "serviceId", "kind"], &[])?;
            let at = time(&i["at"]).ok_or(BAD)?;
            check(
                at <= prior
                    && i["serviceId"]
                        .as_str()
                        .is_some_and(|s| ids.iter().any(|x| x == s))
                    && one(
                        &i["kind"],
                        &[
                            "http_check_failed",
                            "health_failed",
                            "service_stopped",
                            "operation_failed",
                            "operation_active",
                        ],
                    ),
            )?;
            prior = at;
        }
    }
    Ok(())
}
fn graph(v: &Value, limit: usize) -> Result<()> {
    for r in page(v, limit)? {
        exact(
            r,
            &["node", "edges", "edgeOffset", "edgeTotal", "complete"],
            &[],
        )?;
        let n = &r["node"];
        exact(n, &["serviceId", "role", "presence", "availability"], &[])?;
        availability(&n["availability"])?;
        check(
            sid(&n["serviceId"])
                && one(&n["role"], &["service", "provider", "unknown"])
                && one(&n["presence"], &["present", "missing"])
                && (n["presence"] != "missing"
                    || n["role"] == "unknown"
                        && n["availability"]["supported"] == true
                        && n["availability"]["available"] == false
                        && n["availability"]["reasonCode"] == "dependency_blocked"),
        )?;
        check(
            integer(&r["edgeOffset"], 0.0, 4096.0)
                && integer(&r["edgeTotal"], 0.0, 4096.0)
                && r["complete"].is_boolean(),
        )?;
        let edges = list(&r["edges"], 16)?;
        let mut previous = String::new();
        for e in edges {
            exact(e, &["fromServiceId", "toServiceId", "kind", "state"], &[])?;
            check(
                sid(&e["fromServiceId"])
                    && e["toServiceId"] == n["serviceId"]
                    && one(&e["kind"], &["service", "provider"])
                    && one(&e["state"], &["satisfied", "blocked", "unknown"]),
            )?;
            let key = format!(
                "{}\0{}",
                e["fromServiceId"].as_str().unwrap(),
                e["kind"].as_str().unwrap()
            );
            check(previous.is_empty() || previous.as_bytes() < key.as_bytes())?;
            previous = key;
        }
        let offset = r["edgeOffset"].as_f64().unwrap() as usize;
        let total = r["edgeTotal"].as_f64().unwrap() as usize;
        check(
            offset + edges.len() <= total
                && r["complete"] == json!(offset + edges.len() == total)
                && (!edges.is_empty() || offset == 0 && total == 0),
        )?;
    }
    check(v["truncated"] == false)
}
fn metadata(v: &Value, kind: &str, limit: usize, service: Option<&str>) -> Result<()> {
    for r in page(v, limit)? {
        let keys: &[&str] = match kind {
            "inbox" => &[
                "rowId",
                "serviceId",
                "kind",
                "source",
                "severity",
                "status",
                "visibility",
                "createdAt",
                "summary",
                "capabilityIds",
            ],
            "queue" => &[
                "rowId",
                "serviceId",
                "kind",
                "status",
                "severity",
                "createdAt",
                "summary",
                "planId",
            ],
            _ => &[
                "rowId",
                "serviceId",
                "actor",
                "action",
                "status",
                "time",
                "summary",
                "integrity",
            ],
        };
        exact(r, keys, &[])?;
        check(
            id(&r["rowId"])
                && sid(&r["serviceId"])
                && service.is_none_or(|s| r["serviceId"] == s)
                && txt(&r["summary"], 512),
        )?;
        match kind {
            "inbox" => {
                check(
                    one(
                        &r["kind"],
                        &[
                            "system", "workflow", "service", "update", "security", "help", "error",
                        ],
                    ) && one(
                        &r["source"],
                        &[
                            "runtime", "service", "workflow", "updater", "broker", "admin-ui",
                            "system",
                        ],
                    ) && one(
                        &r["severity"],
                        &["info", "success", "warning", "error", "critical"],
                    ) && one(&r["status"], &["unread", "read"])
                        && one(&r["visibility"], &["visible", "hidden"])
                        && time(&r["createdAt"]).is_some(),
                )?;
                strings(&r["capabilityIds"], 128, Some(CAPS))?;
            }
            "queue" => {
                check(
                    one(
                        &r["kind"],
                        &[
                            "update",
                            "recovery",
                            "diagnostic",
                            "blocked_start",
                            "failed_check",
                            "config_drift",
                            "manual",
                        ],
                    ) && one(&r["status"], &["open", "acknowledged", "deferred"])
                        && one(&r["severity"], &["info", "warning", "critical"])
                        && time(&r["createdAt"]).is_some()
                        && nullable_id(&r["planId"]),
                )?;
            }
            _ => {
                check(
                    txt(&r["actor"], 128)
                        && txt(&r["action"], 128)
                        && one(&r["status"], &["success", "failure", "denied", "skipped"])
                        && time(&r["time"]).is_some()
                        && one(&r["integrity"], &["verified", "failed", "unverified"]),
                )?;
            }
        }
    }
    Ok(())
}
pub fn admit(mut v: Value, kind: &Kind) -> Result<Value> {
    if matches!(kind, Kind::Registration) {
        let p = v.get("operation").ok_or(BAD)?;
        check(p.is_object())?;
        for k in [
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
        ] {
            check(p.get(k).is_some())?;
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
            check(p[k].is_string())?;
        }
        check(
            p["kind"] == "service_registration"
                && one(&p["status"], &["completed", "conflict", "unknown"])
                && p["replayed"].is_boolean(),
        )?;
        for k in ["version", "completedAt", "errorCode"] {
            check(p[k].is_null() || p[k].is_string())?;
        }
        return Ok(p.clone());
    }
    if matches!(kind, Kind::Trust) {
        if v.is_array() {
            return Ok(v);
        }
        check(v.is_object() && v.get("error").is_none() && v["ok"] != false)?;
        return Ok(v);
    }
    let envelope = !matches!(kind, Kind::Raw { envelope: false } | Kind::Inspect);
    if envelope {
        if !matches!(kind, Kind::Raw { .. }) {
            exact(
                &v,
                &["contractVersion", "requestId", "generatedAt", "data"],
                &[],
            )?;
            check(id(&v["requestId"]) && time(&v["generatedAt"]).is_some())?;
        }
        check(
            v["contractVersion"] == "service-lasso-operator.v2"
                && v["requestId"].is_string()
                && v["generatedAt"].is_string(),
        )?;
        v = v.get("data").ok_or(BAD)?.clone();
    }
    check(v.is_object() && v.get("error").is_none() && v["ok"] != false)?;
    match kind {
        Kind::Logs { service, limit } => {
            for r in page(&v, *limit)? {
                exact(
                    r,
                    &[
                        "rowId",
                        "serviceId",
                        "stream",
                        "runId",
                        "time",
                        "text",
                        "truncated",
                    ],
                    &[],
                )?;
                check(
                    id(&r["rowId"])
                        && r["serviceId"] == *service
                        && one(&r["stream"], &["combined", "stdout", "stderr", "declared"])
                        && id(&r["runId"])
                        && time(&r["time"]).is_some()
                        && txt(&r["text"], 4096)
                        && r["truncated"].is_boolean(),
                )?;
            }
        }
        Kind::Form { service, kind } => form(&v, kind, service)?,
        Kind::Graph { limit } => graph(&v, *limit)?,
        Kind::Stack { ids } => stack(&v, ids, false)?,
        Kind::Samples { ids } => stack(&v, ids, true)?,
        Kind::Page {
            kind,
            limit,
            service,
        } => metadata(&v, kind, *limit, service.as_deref())?,
        _ => (),
    }
    Ok(v)
}
