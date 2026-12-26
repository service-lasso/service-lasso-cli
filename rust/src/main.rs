mod output;
mod profiles;
mod reads;
use reqwest::{Url, blocking::Client, redirect::Policy};
use serde_json::Value;
use std::{env, io::Read, process::ExitCode, time::Duration};

const HELP: &str = "service-lassoctl 0.1.0 (Rust read migration)\nUsage: service-lassoctl [--core-url <origin> | --connection <name> | --connections <file> --profile <name>] <command> [--json]\nCommands: config path|get core-url|set core-url <url>; connection list|set <name> <url>|use <name>; instance status|inspect; operator discovery|services|detail <id>|availability <id>|logs <id>|forms <id> <kind>|graph|stack-runtime [ids...]|health-samples <ids...>|inbox|queue|audit|operation <id>; service list|operation <id>\nAuthentication: SERVICE_LASSO_CORE_TOKEN (Bearer), SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN (admin).";
type Result<T> = std::result::Result<T, &'static str>;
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
    if let Some(t) = &target.admin {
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
fn run() -> std::result::Result<(), Failure> {
    let mut args = env::args().skip(1);
    let mut words = Vec::new();
    let mut options = profiles::Options::default();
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
            "--core-url" | "--connection" | "--connections" | "--profile" | "--token-env" => {
                let slot = match arg.as_str() {
                    "--core-url" => &mut options.origin,
                    "--connection" => &mut options.connection,
                    "--connections" => &mut options.file,
                    "--profile" => &mut options.profile,
                    _ => &mut options.token_env,
                };
                if slot.is_some() {
                    return Err("invalid_options".into());
                }
                *slot = Some(args.next().ok_or("invalid_options")?);
            }
            "--json" => (),
            _ => words.push(arg),
        }
    }
    let refs: Vec<&str> = words.iter().map(String::as_str).collect();
    if profiles::command(&refs)? {
        return Ok(());
    }
    let selection = reads::command(&words)?;
    let target = profiles::resolve(&options)?;
    let client = Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(2))
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|_| "core_unreachable")?;
    let data = if matches!(selection.kind, reads::Kind::Inspect) {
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
    println!("{}", output::json(&data));
    Ok(())
}
fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(failure) => {
            match failure {
                Failure::NonJson => {
                    eprintln!("Error [invalid_core_response]: Core returned a non-JSON response.")
                }
                Failure::Http(status) => {
                    eprintln!("Error [core_api_error]: Core returned HTTP {status}.")
                }
                Failure::Code(code) => {
                    let message = match code {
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
