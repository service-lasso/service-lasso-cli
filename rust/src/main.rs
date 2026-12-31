mod authoring;
mod completion;
mod mutations;
mod output;
mod profiles;
mod reads;
use reqwest::{Url, blocking::Client, redirect::Policy};
use serde_json::Value;
use std::{
    env,
    io::Read,
    process::ExitCode,
    time::{Duration, Instant},
};

const VERSION: &str = env!("SERVICE_LASSO_BUILD_VERSION");
const HELP: &str = "Usage: service-lassoctl [--core-url <origin> | --connection <name> | --connections <file> --profile <name>] <command> [--json]\nCommands: config path|get core-url|set core-url <url>; connection list|set <name> <url>|use <name>; instance status|inspect; operator discovery|services|detail <id>|availability <id>|logs <id>|forms <id> <kind>|graph|stack-runtime [ids...]|health-samples <ids...>|inbox|queue|audit|operation <id>|preview <id> <action>|execute <id> <flags> --confirm [--auto-approve]|run <id> <action> --confirm [--auto-approve]|cancel <operation> --confirm; completion bash|zsh|powershell; service template|init <id> [--directory <path>] [--name <name>] [--template-root <path>] [--dry-run]|list|operation <id>|register <flags> --confirm [--auto-approve]|remove <id> --confirm; trust certificates|services|approve <id> --confirm [--auto-approve]|revoke <publisher> --confirm|insecure <id> --reason <text> --confirm\nAuthentication: SERVICE_LASSO_CORE_TOKEN (Bearer), SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN (admin).";
type Result<T> = std::result::Result<T, &'static str>;
const GLOBAL_VALUES: [&str; 5] = [
    "--core-url",
    "--connection",
    "--connections",
    "--profile",
    "--token-env",
];
fn set_option(options: &mut profiles::Options, key: &str, value: String) -> Result<()> {
    let slot = match key {
        "--core-url" => &mut options.origin,
        "--connection" => &mut options.connection,
        "--connections" => &mut options.file,
        "--profile" => &mut options.profile,
        "--token-env" => &mut options.token_env,
        _ => return Err("invalid_options"),
    };
    if slot.is_some() {
        return Err("invalid_options");
    }
    *slot = Some(value);
    Ok(())
}

fn token(name: &str) -> Result<Option<String>> {
    match env::var(name) {
        Ok(v) if v.is_empty() => Ok(None),
        Ok(v) if v.bytes().all(|b| b.is_ascii_graphic()) => Ok(Some(v)),
        Ok(_) | Err(env::VarError::NotUnicode(_)) => Err("invalid_core_token"),
        Err(env::VarError::NotPresent) => Ok(None),
    }
}
#[derive(Debug)]
enum Failure {
    Code(&'static str),
    Http(u16),
    NonJson,
    Mutation(mutations::Error),
}
impl From<&'static str> for Failure {
    fn from(code: &'static str) -> Self {
        Self::Code(code)
    }
}
fn get(
    client: &Client,
    target: &profiles::Target,
    path: &str,
    strict: bool,
) -> std::result::Result<Value, Failure> {
    let url = Url::parse(&(target.url.as_str().trim_end_matches('/').to_string() + path))
        .map_err(|_| "invalid_core_url")?;
    let mut request = client.get(url).header("accept", "application/json");
    if let Some(t) = &target.bearer {
        request = request.bearer_auth(t);
    }
    if (target.profile_admin || path.starts_with("/api/operator/operations/"))
        && let Some(t) = &target.admin
    {
        request = request.header("x-service-lasso-admin-token", t);
    }
    let response = request.send().map_err(|_| "core_unreachable")?;
    if matches!(response.status().as_u16(), 301 | 302 | 303 | 307 | 308) {
        return Err("core_unreachable".into());
    }
    if !response.status().is_success() {
        return Err(Failure::Http(response.status().as_u16()));
    }
    let maximum = if strict { 262144 } else { 1024 * 1024 };
    let mut body = Vec::new();
    response
        .take(maximum + 1)
        .read_to_end(&mut body)
        .map_err(|_| "core_unreachable")?;
    if body.len() as u64 > maximum {
        return Err("invalid_core_response".into());
    }
    Ok(if body.is_empty() {
        Value::Object(serde_json::Map::new())
    } else if strict {
        std::str::from_utf8(&body).map_err(|_| "invalid_core_response")?;
        reads::parse_json(&body).map_err(|_| Failure::NonJson)?
    } else {
        serde_json::from_slice(&body).map_err(|_| Failure::NonJson)?
    })
}
struct MutationHttp<'a> {
    client: &'a Client,
    target: &'a profiles::Target,
}
fn transport_error(code: &'static str, message: impl Into<String>) -> mutations::Error {
    let mut error = mutations::Error::new(code, message);
    if code == "core_unreachable" {
        error.hint = Some(
            "Set SERVICE_LASSO_CORE_URL or run `service-lassoctl config set core-url <url>`."
                .into(),
        );
    }
    error
}
fn failure_code(raw: &[u8]) -> Option<&'static str> {
    let value: Value = serde_json::from_slice(raw).ok()?;
    let record = value.as_object()?;
    let nested = record
        .get("error")
        .and_then(Value::as_object)
        .and_then(|error| error.get("code"))
        .and_then(Value::as_str);
    let candidate = record
        .get("code")
        .and_then(Value::as_str)
        .or_else(|| record.get("error").and_then(Value::as_str))
        .or(nested)?;
    match candidate {
        "awaiting_approval" => Some("awaiting_approval"),
        "certificate_expired" => Some("certificate_expired"),
        "publisher_revoked" => Some("publisher_revoked"),
        "service_not_approved" => Some("service_not_approved"),
        _ => None,
    }
}
fn failure_error(code: &'static str) -> mutations::Error {
    let mut error = match code {
        "awaiting_approval" => transport_error(
            "awaiting_approval",
            "Core requires approval before this action can run.",
        ),
        "certificate_expired" => transport_error(
            "certificate_expired",
            "Core rejected the action because the service certificate has expired.",
        ),
        "publisher_revoked" => transport_error(
            "publisher_revoked",
            "Core rejected the action because the publisher has been revoked.",
        ),
        _ => transport_error(
            "service_not_approved",
            "Core rejected the action because the service is not approved.",
        ),
    };
    error.hint = match code {
        "awaiting_approval" | "service_not_approved" => Some(
            "Approve the service with `service-lassoctl trust approve <service-id> --confirm`, or re-run with --auto-approve."
                .into(),
        ),
        "certificate_expired" => Some("Renew or reissue the certificate before retrying.".into()),
        _ => Some("Restore a trusted publisher before retrying.".into()),
    };
    error
}
impl mutations::Transport for MutationHttp<'_> {
    fn request(
        &mut self,
        path: &str,
        body: Option<&Value>,
        deadline: Option<Instant>,
        accept_conflict: bool,
    ) -> mutations::Result<Value> {
        let url = Url::parse(&(self.target.url.as_str().trim_end_matches('/').to_string() + path))
            .map_err(|_| transport_error("invalid_core_url", "Invalid Core URL."))?;
        let mut request = if let Some(body) = body {
            let bytes = serde_json::to_vec(body)
                .map_err(|_| transport_error("invalid_options", "Invalid command options."))?;
            if bytes.len() > 65536 {
                return Err(transport_error(
                    "invalid_options",
                    "Invalid command options.",
                ));
            }
            self.client
                .post(url)
                .header("content-type", "application/json")
                .body(bytes)
        } else {
            self.client.get(url)
        }
        .header("accept", "application/json");
        if let Some(t) = &self.target.bearer {
            request = request.bearer_auth(t);
        }
        if (self.target.profile_admin || path == "/api/runtime/actions/importService")
            && let Some(t) = &self.target.admin
        {
            request = request.header("x-service-lasso-admin-token", t);
        }
        if let Some(deadline) = deadline {
            let remaining = deadline
                .checked_duration_since(Instant::now())
                .ok_or_else(|| {
                    transport_error(
                        "operation_timeout",
                        "Timed out waiting for the accepted Core operation.",
                    )
                })?;
            request = request.timeout(remaining);
        }
        let unreachable =
            || transport_error("core_unreachable", "Could not reach Service Lasso Core.");
        let response = request.send().map_err(|_| unreachable())?;
        let status = response.status();
        if matches!(status.as_u16(), 301 | 302 | 303 | 307 | 308) {
            return Err(unreachable());
        }
        let accepted_conflict = accept_conflict && status.as_u16() == 409;
        if !status.is_success() && !accepted_conflict {
            let mut error_bytes = Vec::new();
            let _ = response.take(65537).read_to_end(&mut error_bytes);
            if let Some(code) = failure_code(&error_bytes) {
                return Err(failure_error(code));
            }
            return Err(transport_error(
                "core_api_error",
                format!("Core returned HTTP {}.", status.as_u16()),
            ));
        }
        let mut bytes = Vec::new();
        response
            .take(262145)
            .read_to_end(&mut bytes)
            .map_err(|_| unreachable())?;
        if bytes.len() > 262144 || std::str::from_utf8(&bytes).is_err() {
            return Err(transport_error(
                "invalid_core_response",
                "Core returned an invalid operator/v2 response.",
            ));
        }
        if accepted_conflict && let Some(code) = failure_code(&bytes) {
            return Err(failure_error(code));
        }
        if bytes.is_empty() {
            return Ok(Value::Object(serde_json::Map::new()));
        }
        reads::parse_json(&bytes).map_err(|_| {
            transport_error(
                "invalid_core_response",
                "Core returned a non-JSON response.",
            )
        })
    }
}
struct Console;
impl mutations::Sink for Console {
    fn value(&mut self, value: &Value) {
        println!("{}", output::json(value));
    }
    fn stdout(&mut self, text: &str) {
        print!("{text}");
    }
    fn stderr(&mut self, text: &str) {
        eprint!("{text}");
    }
}
fn run() -> std::result::Result<(), Failure> {
    let arguments = env::args_os()
        .skip(1)
        .map(|s| {
            s.into_string()
                .map_err(|_| Failure::Code("invalid_options"))
        })
        .collect::<std::result::Result<Vec<_>, _>>()?;
    let mut args = arguments.into_iter();
    let mut json_mode = false;
    let mut words = Vec::new();
    let mut options = profiles::Options::default();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--directory" | "--name" | "--template-root"
                if words.first().map(String::as_str) == Some("service")
                    && words.get(1).map(String::as_str) == Some("init")
                    && args.as_slice().first().is_none_or(|word| {
                        let key = word.split_once('=').map_or(word.as_str(), |(key, _)| key);
                        !GLOBAL_VALUES.contains(&key)
                    }) =>
            {
                // Local option values are literal; parent options are extracted first, as in Node.
                words.push(arg);
                words.push(args.next().ok_or("invalid_options")?);
            }
            "--help" | "-h" => {
                println!("service-lassoctl {VERSION} (Rust migration)\n{HELP}");
                return Ok(());
            }
            "--version" | "-V" => {
                println!("{VERSION}");
                return Ok(());
            }
            key if GLOBAL_VALUES.contains(&key) => {
                set_option(&mut options, key, args.next().ok_or("invalid_options")?)?;
            }
            value
                if value
                    .split_once('=')
                    .is_some_and(|(key, _)| GLOBAL_VALUES.contains(&key)) =>
            {
                let (key, value) = value.split_once('=').ok_or("invalid_options")?;
                set_option(&mut options, key, value.to_owned())?;
            }
            "--" if words.first().map(String::as_str) == Some("completion")
                || words.first().map(String::as_str) == Some("service")
                    && matches!(words.get(1).map(String::as_str), Some("init" | "template")) =>
            {
                words.push(arg);
                words.extend(args);
                break;
            }
            "--json" => json_mode = true,
            _ => words.push(arg),
        }
    }
    let refs: Vec<&str> = words.iter().map(String::as_str).collect();
    if refs.first() == Some(&"completion") {
        let mut shells = refs[1..].to_vec();
        if let Some(at) = shells.iter().position(|s| *s == "--") {
            shells.remove(at);
        }
        if shells.len() != 1 || json_mode {
            return Err("invalid_options".into());
        }
        print!("{}", completion::source(shells[0])?);
        return Ok(());
    }
    if let Some(value) = authoring::command(&words)? {
        println!("{}", output::json(&value));
        return Ok(());
    }
    if profiles::command(&refs)? {
        return Ok(());
    }
    let mutation = mutations::parse(&words, json_mode).map_err(Failure::Mutation)?;
    let selection = if mutation.is_none() {
        Some(reads::command(&words)?)
    } else {
        None
    };
    let target = profiles::resolve(&options)?;
    let client = Client::builder()
        .no_proxy()
        .retry(reqwest::retry::never())
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(2))
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|_| "core_unreachable")?;
    if let Some(command) = mutation {
        mutations::execute(
            command,
            &mut MutationHttp {
                client: &client,
                target: &target,
            },
            &mut Console,
        )
        .map_err(Failure::Mutation)?;
        return Ok(());
    }
    let selection = selection.unwrap();
    let mut data = if matches!(selection.kind, reads::Kind::Inspect) {
        let mut result = serde_json::Map::new();
        for (key, path) in ["health", "instance", "capabilities"]
            .iter()
            .zip(&selection.paths)
        {
            let v = get(&client, &target, path, false)?;
            result.insert(
                (*key).to_string(),
                reads::admit(v, &reads::Kind::Raw { envelope: false })?,
            );
        }
        Value::Object(result)
    } else {
        let v = get(&client, &target, &selection.paths[0], selection.strict())?;
        reads::admit(v, &selection.kind)?
    };
    if words.len() == 3 && words[0] == "operator" && words[1] == "operation" {
        data = mutations::operation_read(&data).map_err(Failure::Mutation)?;
        if data["operation"]["operationId"] != words[2] {
            return Err(Failure::Mutation(mutations::Error::new(
                "invalid_core_response",
                "Core returned an invalid operator execution response.",
            )));
        }
    }
    if words.len() == 3 && words[0] == "service" && words[1] == "operation" {
        data = mutations::registration_read(&serde_json::json!({"operation":data}))
            .map_err(Failure::Mutation)?;
        if data["id"] != words[2] {
            return Err(Failure::Mutation(mutations::Error::new(
                "invalid_core_response",
                "Core returned an invalid service-registration operation response.",
            )));
        }
    }
    println!("{}", output::json(&data));
    Ok(())
}
fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(failure) => {
            match failure {
                Failure::Mutation(error) => {
                    eprintln!("Error [{}]: {}", error.code, error.message);
                    if let Some(hint) = error.hint {
                        eprintln!("Hint: {hint}");
                    }
                }
                Failure::NonJson => {
                    eprintln!("Error [invalid_core_response]: Core returned a non-JSON response.")
                }
                Failure::Http(status) => {
                    eprintln!("Error [core_api_error]: Core returned HTTP {status}.")
                }
                Failure::Code(code) => {
                    let message = match code {
                        "invalid_service_id" => {
                            "Service id must use lowercase letters, numbers, and hyphens (2-64 characters)."
                        }
                        "template_identity_unavailable" => {
                            "No accepted immutable service-template identity is available; project creation is blocked until the template owner publishes and accepts the checksum-bound candidate."
                        }
                        "invalid_template_bundle" => {
                            "The local template bundle did not satisfy the accepted metadata, archive and payload contract."
                        }
                        "unsupported_completion_shell" => "Choose powershell, bash, or zsh.",
                        code if code.starts_with("confined_writer_") => {
                            "The project destination could not be created through the confined writer."
                        }
                        "unsafe_scaffold_destination" => {
                            "The project destination could not be created through the confined writer."
                        }
                        "invalid_operator_selection" => "Invalid operator read selection.",
                        "invalid_core_response" => "Core returned an invalid operator/v2 response.",
                        "core_unreachable" => "Could not reach Service Lasso Core.",
                        _ => "The command could not be completed.",
                    };
                    eprintln!("Error [{code}]: {message}");
                    if code == "core_unreachable" {
                        eprintln!(
                            "Hint: Set SERVICE_LASSO_CORE_URL or run `service-lassoctl config set core-url <url>`."
                        );
                    }
                }
            }
            ExitCode::FAILURE
        }
    }
}
