//! JSON.stringify-compatible two-space machine output (including JS number/key rules).
use serde_json::Value;
pub fn json(value: &Value) -> String {
    fn render(v: &Value, depth: usize) -> String {
        let pad = "  ".repeat(depth);
        let next = "  ".repeat(depth + 1);
        match v {
            Value::Null => "null".into(),
            Value::Bool(b) => b.to_string(),
            Value::Number(n) => ryu_js::Buffer::new()
                .format(n.as_f64().unwrap())
                .to_string(),
            Value::String(s) => serde_json::to_string(s).unwrap(),
            Value::Array(a) => {
                if a.is_empty() {
                    "[]".into()
                } else {
                    format!(
                        "[\n{}\n{pad}]",
                        a.iter()
                            .map(|v| format!("{next}{}", render(v, depth + 1)))
                            .collect::<Vec<_>>()
                            .join(",\n")
                    )
                }
            }
            Value::Object(m) => {
                if m.is_empty() {
                    return "{}".into();
                }
                let index = |s: &str| {
                    s.parse::<u32>()
                        .ok()
                        .filter(|n| *n != u32::MAX && n.to_string() == s)
                };
                let mut numeric = m
                    .keys()
                    .filter_map(|k| index(k).map(|n| (n, k)))
                    .collect::<Vec<_>>();
                numeric.sort_by_key(|(n, _)| *n);
                let keys = numeric
                    .into_iter()
                    .map(|(_, k)| k)
                    .chain(m.keys().filter(|k| index(k).is_none()));
                let rows = keys
                    .map(|k| {
                        format!(
                            "{next}{}: {}",
                            serde_json::to_string(k).unwrap(),
                            render(&m[k], depth + 1)
                        )
                    })
                    .collect::<Vec<_>>();
                format!("{{\n{}\n{pad}}}", rows.join(",\n"))
            }
        }
    }
    render(value, 0)
}
