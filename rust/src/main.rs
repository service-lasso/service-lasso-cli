use reqwest::{Url, blocking::Client, redirect::Policy};
use serde_json::Value;
use std::{env, io::Read, net::IpAddr, process::ExitCode, time::Duration};

const HELP: &str = "service-lassoctl 0.1.0 (Rust read migration)\nUsage: service-lassoctl --core-url <numeric-loopback-http-origin> <command> [--json]\nCommands: instance status; operator discovery|services|detail <id>|availability <id>; service list\nAuthentication: SERVICE_LASSO_CORE_TOKEN (Bearer), SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN (admin).";
type Result<T> = std::result::Result<T, &'static str>;
fn token(name: &str) -> Result<Option<String>> {
    match env::var(name) {
        Ok(v) if v.is_empty() => Ok(None),
        Ok(v) if v.bytes().all(|b| b.is_ascii_graphic()) => Ok(Some(v)),
        Ok(_) | Err(env::VarError::NotUnicode(_)) => Err("invalid_core_token"),
        Err(env::VarError::NotPresent) => Ok(None),
    }
}
fn run() -> Result<()> {
    let mut args = env::args().skip(1);
    let mut words = Vec::new();
    let mut origin = None;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--help" | "-h" => {
                println!("{HELP}");
                return Ok(());
            }
            "--version" | "-V" => {
                println!("0.1.0");
                return Ok(());
            }
            "--core-url" if origin.is_none() => {
                origin = Some(args.next().ok_or("invalid_core_url")?)
            }
            "--json" => (),
            _ => words.push(arg),
        }
    }
    let raw = origin.ok_or("explicit_core_url_required")?;
    let url = Url::parse(&raw).map_err(|_| "invalid_core_url")?;
    let host = url
        .host_str()
        .ok_or("invalid_core_url")?
        .trim_matches(['[', ']']);
    // Validate the literal authority too: URL parsers normalize integer/hex IPv4 aliases.
    let authority = raw.strip_prefix("http://").ok_or("invalid_core_url")?;
    let authority = authority.strip_suffix('/').unwrap_or(authority);
    if authority
        .bytes()
        .any(|b| b.is_ascii_whitespace() || b.is_ascii_control() || b"/\\?#".contains(&b))
    {
        return Err("invalid_core_url");
    }
    let literal_host = if authority.starts_with('[') {
        authority
            .split(']')
            .next()
            .unwrap_or("")
            .trim_start_matches('[')
    } else {
        authority.split(':').next().unwrap_or("")
    };
    if url.scheme() != "http"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
        || !literal_host
            .parse::<IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
        || !host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
    {
        return Err("invalid_core_url");
    }
    let words: Vec<&str> = words.iter().map(String::as_str).collect();
    let (path, envelope) = match words.as_slice() {
        ["instance", "status"] => ("/api/health".to_string(), false),
        ["operator", "discovery"] => ("/api/operator/v2/discovery".to_string(), true),
        ["operator", "services"] | ["service", "list"] => {
            ("/api/operator/v2/services".to_string(), true)
        }
        ["operator", kind @ ("detail" | "availability"), id] => {
            if id.is_empty()
                || id.len() > 200
                || matches!(*id, "." | "..")
                || id.chars().any(|c| c.is_control() || c == '/' || c == '\\')
            {
                return Err("invalid_service_id");
            }
            let encoded: String = id
                .bytes()
                .map(|b| {
                    if b.is_ascii_alphanumeric() || b"._-~".contains(&b) {
                        (b as char).to_string()
                    } else {
                        format!("%{b:02X}")
                    }
                })
                .collect();
            (
                format!(
                    "/api/operator/v2/services/{encoded}{}",
                    if *kind == "availability" {
                        "/lifecycle-availability"
                    } else {
                        ""
                    }
                ),
                true,
            )
        }
        _ => return Err("unknown_command"),
    };
    let bearer = token("SERVICE_LASSO_CORE_TOKEN")?;
    let admin = token("SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN")?;
    let client = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(2))
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|_| "core_unreachable")?;
    let mut request = client
        .get(url.join(&path).map_err(|_| "invalid_core_url")?)
        .header("accept", "application/json");
    if let Some(t) = bearer {
        request = request.bearer_auth(t);
    }
    if let Some(t) = admin {
        request = request.header("x-service-lasso-admin-token", t);
    }
    let response = request.send().map_err(|_| "core_unreachable")?;
    if !response.status().is_success() {
        return Err("core_api_error");
    }
    let mut body = Vec::new();
    response
        .take(1024 * 1024 + 1)
        .read_to_end(&mut body)
        .map_err(|_| "core_unreachable")?;
    if body.len() > 1024 * 1024 {
        return Err("invalid_core_response");
    }
    let value: Value = serde_json::from_slice(&body).map_err(|_| "invalid_core_response")?;
    let data = if envelope {
        if value.get("contractVersion").and_then(Value::as_str) != Some("service-lasso-operator.v2")
            || !value.get("requestId").is_some_and(Value::is_string)
            || !value.get("generatedAt").is_some_and(Value::is_string)
        {
            return Err("invalid_core_response");
        }
        value.get("data").ok_or("invalid_core_response")?
    } else {
        &value
    };
    if !data.is_object()
        || data.get("error").is_some()
        || data.get("ok") == Some(&Value::Bool(false))
    {
        return Err("invalid_core_response");
    }
    println!(
        "{}",
        serde_json::to_string_pretty(data).map_err(|_| "invalid_core_response")?
    );
    Ok(())
}
fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(code) => {
            eprintln!("Error [{code}]: The command could not be completed.");
            ExitCode::FAILURE
        }
    }
}
