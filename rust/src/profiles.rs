use crate::{Result, token};
use reqwest::Url;
use serde::{
    Deserialize, Deserializer,
    de::{self, MapAccess, SeqAccess, Visitor},
};
use serde_json::{Value, json};
use std::{
    env, fmt,
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::PathBuf,
};

// Preserve duplicate keys during admission instead of silently accepting the last value.
struct Json(Value);
impl<'de> Deserialize<'de> for Json {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Json;
            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("bounded JSON")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> std::result::Result<Json, A::Error> {
                let mut m = serde_json::Map::new();
                while let Some(k) = a.next_key::<String>()? {
                    if k.len() > 128 || m.len() >= 1024 || m.contains_key(&k) {
                        return Err(de::Error::custom("invalid object"));
                    }
                    m.insert(k, a.next_value::<Json>()?.0);
                }
                Ok(Json(Value::Object(m)))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> std::result::Result<Json, A::Error> {
                let mut v = Vec::new();
                while let Some(x) = a.next_element::<Json>()? {
                    if v.len() >= 1024 {
                        return Err(de::Error::custom("invalid array"));
                    }
                    v.push(x.0);
                }
                Ok(Json(Value::Array(v)))
            }
            fn visit_str<E: de::Error>(self, v: &str) -> std::result::Result<Json, E> {
                if v.len() > 4096 {
                    return Err(E::custom("invalid string"));
                }
                Ok(Json(Value::String(v.into())))
            }
            fn visit_bool<E: de::Error>(self, v: bool) -> std::result::Result<Json, E> {
                Ok(Json(Value::Bool(v)))
            }
            fn visit_i64<E: de::Error>(self, v: i64) -> std::result::Result<Json, E> {
                Ok(Json(v.into()))
            }
            fn visit_u64<E: de::Error>(self, v: u64) -> std::result::Result<Json, E> {
                Ok(Json(v.into()))
            }
            fn visit_f64<E: de::Error>(self, v: f64) -> std::result::Result<Json, E> {
                Ok(Json(json!(v)))
            }
            fn visit_unit<E: de::Error>(self) -> std::result::Result<Json, E> {
                Ok(Json(Value::Null))
            }
        }
        d.deserialize_any(V)
    }
}
fn depth(v: &Value, n: usize) -> bool {
    n <= 16
        && match v {
            Value::Array(a) => a.iter().all(|x| depth(x, n + 1)),
            Value::Object(m) => m.values().all(|x| depth(x, n + 1)),
            _ => true,
        }
}
fn read(path: &std::path::Path, code: &'static str) -> Result<Value> {
    let mut b = Vec::new();
    fs::File::open(path)
        .map_err(|_| code)?
        .take(1048577)
        .read_to_end(&mut b)
        .map_err(|_| code)?;
    if b.is_empty() || b.len() > 1048576 {
        return Err(code);
    }
    let mut d = serde_json::Deserializer::from_slice(&b);
    let v = Json::deserialize(&mut d).map_err(|_| code)?.0;
    d.end().map_err(|_| code)?;
    if !depth(&v, 0) {
        return Err(code);
    }
    Ok(v)
}
fn text(v: &Value, k: &str) -> Result<Option<String>> {
    match v.get(k) {
        None => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.clone())),
        _ => Err("invalid_config"),
    }
}
fn first(a: Option<String>, b: Option<String>) -> Option<String> {
    a.filter(|s| !s.trim().is_empty())
        .or(b.filter(|s| !s.trim().is_empty()))
        .map(|s| s.trim().to_string())
}
fn environment(k: &str) -> Option<String> {
    env::var(k).ok()
}
fn name(n: &str) -> Result<()> {
    if (2..=64).contains(&n.len())
        && n.as_bytes()[0].is_ascii_lowercase()
        && n.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
    {
        Ok(())
    } else {
        Err("invalid_connection_name")
    }
}
fn origin(s: &str) -> Result<String> {
    let authority = s
        .strip_prefix("http://")
        .or_else(|| s.strip_prefix("https://"))
        .ok_or("invalid_core_url")?;
    let authority = authority.strip_suffix('/').unwrap_or(authority);
    if authority
        .bytes()
        .any(|b| b.is_ascii_whitespace() || b.is_ascii_control() || b"/\\?#".contains(&b))
    {
        return Err("invalid_core_url");
    }
    let u = Url::parse(s).map_err(|_| "invalid_core_url")?;
    if !["http", "https"].contains(&u.scheme())
        || u.host_str().is_none()
        || !u.username().is_empty()
        || u.password().is_some()
        || u.path() != "/"
        || u.query().is_some()
        || u.fragment().is_some()
    {
        return Err("invalid_core_url");
    }
    Ok(u.origin().ascii_serialization())
}
fn local(u: &Url) -> bool {
    let h = u.host_str().unwrap_or("").trim_matches(['[', ']']);
    h == "localhost"
        || h.parse::<std::net::IpAddr>().is_ok_and(|ip| match ip {
            std::net::IpAddr::V4(v) => v.is_loopback(),
            std::net::IpAddr::V6(v) => {
                v.is_loopback() || v.to_ipv4_mapped().is_some_and(|v| v.is_loopback())
            }
        })
}
fn config_path() -> Result<PathBuf> {
    let h = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .ok_or("config_home_unavailable")?;
    Ok(PathBuf::from(h).join(".service-lasso-cli/config.json"))
}
fn config() -> Result<Value> {
    let p = config_path()?;
    let mut c = match read(&p, "invalid_config") {
        Ok(v) => v,
        Err(_) if !p.exists() => json!({}),
        Err(e) => return Err(e),
    };
    if !c.is_object() {
        return Err("invalid_config");
    }
    if let Some(s) = text(&c, "coreUrl")? {
        if s.is_empty() {
            c.as_object_mut().unwrap().remove("coreUrl");
        } else {
            c["coreUrl"] = origin(&s)?.into();
        }
    }
    if let Some(v) = c.get_mut("connections") {
        let m = v.as_object_mut().ok_or("invalid_config")?;
        for (n, p) in m {
            name(n)?;
            if !p.is_object() || p.as_object().unwrap().len() != 1 {
                return Err("invalid_config");
            }
            let s = text(p, "coreUrl")?.ok_or("invalid_config")?;
            p["coreUrl"] = origin(&s)?.into();
        }
    }
    if let Some(n) = text(&c, "defaultConnection")?.filter(|n| !n.is_empty()) {
        name(&n)?;
        if c.get("connections").and_then(|v| v.get(&n)).is_none() {
            return Err("invalid_config");
        }
    }
    if c["defaultConnection"] == "" {
        c.as_object_mut().unwrap().remove("defaultConnection");
    }
    let mut normalized = json!({});
    for key in ["coreUrl", "connections", "defaultConnection"] {
        if let Some(value) = c.get(key) {
            normalized[key] = value.clone();
        }
    }
    Ok(normalized)
}
fn save(c: &Value) -> Result<()> {
    let p = config_path()?;
    let dir = p.parent().unwrap();
    fs::create_dir_all(dir).map_err(|_| "config_write_failed")?;
    let tmp = dir.join(format!("config.json.{}.tmp", std::process::id()));
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut f = opts.open(&tmp).map_err(|_| "config_write_failed")?;
    let result = (|| {
        f.write_all(format!("{}\n", serde_json::to_string_pretty(c).unwrap()).as_bytes())
            .map_err(|_| "config_write_failed")?;
        f.sync_all().map_err(|_| "config_write_failed")?;
        drop(f);
        fs::rename(&tmp, &p).map_err(|_| "config_write_failed")
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result
}
#[derive(Default)]
pub struct Options {
    pub origin: Option<String>,
    pub connection: Option<String>,
    pub file: Option<String>,
    pub profile: Option<String>,
    pub token_env: Option<String>,
}
pub struct Target {
    pub url: Url,
    pub bearer: Option<String>,
    pub admin: Option<String>,
    pub profile_admin: bool,
}
pub fn command(w: &[&str]) -> Result<bool> {
    if !matches!(w.first(), Some(&"config" | &"connection")) {
        return Ok(false);
    }
    if w == ["config", "path"] {
        println!("{}", config_path()?.display());
        return Ok(true);
    }
    let mut c = config()?;
    let output = match w {
        ["config", "get", "core-url"] => {
            json!({"key":"core-url","value":ordinary(&Options::default(),&c)?})
        }
        ["config", "set", "core-url", s] => {
            c["coreUrl"] = origin(s)?.into();
            save(&c)?;
            json!({"key":"core-url","value":c["coreUrl"],"path":config_path()?})
        }
        ["connection", "list"] => {
            let mut rows = Vec::new();
            if let Some(m) = c["connections"].as_object() {
                for (n, p) in m {
                    rows.push(json!({"name":n,"coreUrl":p["coreUrl"],"default":c["defaultConnection"]==*n}));
                }
            }
            json!(rows)
        }
        ["connection", "set", n, s] => {
            name(n)?;
            let u = origin(s)?;
            if c.get("connections").is_none() {
                c["connections"] = json!({});
            }
            c["connections"][*n] = json!({"coreUrl":u});
            if c.get("defaultConnection").is_none() {
                c["defaultConnection"] = json!(n);
            }
            save(&c)?;
            json!({"name":n,"coreUrl":u,"default":c["defaultConnection"]==*n})
        }
        ["connection", "use", n] => {
            name(n)?;
            if c["connections"].get(*n).is_none() {
                return Err("unknown_connection");
            }
            c["defaultConnection"] = json!(n);
            save(&c)?;
            json!({"name":n,"default":true})
        }
        ["config", "get", _] | ["config", "set", _, _] => return Err("unknown_config_key"),
        _ => return Err("unknown_command"),
    };
    println!("{}", serde_json::to_string_pretty(&output).unwrap());
    Ok(true)
}
fn ordinary(o: &Options, c: &Value) -> Result<String> {
    if let Some(s) = o
        .origin
        .clone()
        .or(environment("SERVICE_LASSO_CORE_URL"))
        .filter(|s| !s.is_empty())
    {
        return origin(&s);
    }
    let n = o
        .connection
        .clone()
        .or(environment("SERVICE_LASSO_CONNECTION"))
        .or(text(c, "defaultConnection")?);
    if let Some(n) = n.filter(|n| !n.is_empty()) {
        name(&n)?;
        return c["connections"]
            .get(&n)
            .and_then(|v| v["coreUrl"].as_str())
            .map(String::from)
            .ok_or("unknown_connection");
    }
    origin(c["coreUrl"].as_str().unwrap_or("http://127.0.0.1:17883"))
}
fn admit(s: &str, mode: &str, scopes: &[Value]) -> Result<Url> {
    let u = Url::parse(s).map_err(|_| "invalid_connection_profile")?;
    if !["http", "https"].contains(&u.scheme())
        || u.host_str().is_none()
        || !u.username().is_empty()
        || u.password().is_some()
        || u.query().is_some()
        || u.fragment().is_some()
        || !["local-admin", "oauth-bearer"].contains(&mode)
    {
        return Err("invalid_connection_profile");
    }
    if !local(&u)
        && (u.scheme() != "https"
            || mode != "oauth-bearer"
            || !scopes.contains(&json!("service-lasso:read")))
    {
        return Err("remote_profile_admission");
    }
    Ok(u)
}
pub fn resolve(o: &Options) -> Result<Target> {
    let file = first(
        o.file.clone(),
        environment("SERVICE_LASSO_CONNECTIONS_CONFIG"),
    );
    let selected = first(o.profile.clone(), environment("SERVICE_LASSO_API_PROFILE"));
    if file.is_some() || selected.is_some() || o.token_env.is_some() {
        if o.connection.is_some() {
            return Err("conflicting_connection_options");
        }
        let d = read(
            std::path::Path::new(&file.ok_or("invalid_connection_profile")?),
            "invalid_connection_profile",
        )?;
        let m = d.as_object().ok_or("invalid_connection_profile")?;
        if m.keys()
            .any(|k| !["defaultProfile", "profiles"].contains(&k.as_str()))
        {
            return Err("invalid_connection_profile");
        }
        let default = text(&d, "defaultProfile").map_err(|_| "invalid_connection_profile")?;
        let ps = d["profiles"]
            .as_object()
            .ok_or("invalid_connection_profile")?;
        if ps.is_empty() || ps.len() > 32 {
            return Err("invalid_connection_profile");
        }
        for (n, p) in ps {
            let m = p.as_object().ok_or("invalid_connection_profile")?;
            if n.is_empty()
                || n.len() > 80
                || !n
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"_.:-".contains(&c))
                || m.keys()
                    .any(|k| !["url", "tokenEnv", "authMode", "scopes"].contains(&k.as_str()))
            {
                return Err("invalid_connection_profile");
            }
            for k in ["url", "tokenEnv", "authMode"] {
                text(p, k).map_err(|_| "invalid_connection_profile")?;
            }
            if p["tokenEnv"].as_str().is_some_and(|s| s.len() > 128) {
                return Err("invalid_connection_profile");
            }
            let scopes = match p.get("scopes") {
                None => &[][..],
                Some(Value::Array(a)) if a.len() <= 16 && a.iter().all(Value::is_string) => {
                    a.as_slice()
                }
                _ => return Err("invalid_connection_profile"),
            };
            if let Some(s) = p["url"].as_str().filter(|s| !s.is_empty()) {
                admit(
                    s,
                    p["authMode"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .unwrap_or("local-admin"),
                    scopes,
                )?;
            }
        }
        let explicit = first(selected, default);
        let n = explicit.as_deref().unwrap_or("default");
        let empty = json!({});
        let p = match ps.get(n) {
            Some(p) => p,
            None if explicit.is_none() => &empty,
            _ => return Err("invalid_connection_profile"),
        };
        let mode = p["authMode"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("local-admin");
        let scopes = p["scopes"].as_array().map(Vec::as_slice).unwrap_or(&[]);
        let s = first(
            first(o.origin.clone(), environment("SERVICE_LASSO_API_URL")),
            p["url"].as_str().map(String::from),
        )
        .unwrap_or("http://127.0.0.1:17883".into());
        let url = admit(&s, mode, scopes)?;
        let key = first(
            first(
                o.token_env.clone(),
                environment("SERVICE_LASSO_API_TOKEN_ENV"),
            ),
            p["tokenEnv"].as_str().map(String::from),
        )
        .unwrap_or("SERVICE_LASSO_API_TOKEN".into());
        if key.len() > 128 || key.contains(['\0', '=']) {
            return Err("invalid_connection_profile");
        }
        let t = token(&key)
            .map_err(|_| "invalid_profile_token")?
            .ok_or("invalid_profile_token")?;
        if token("SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN")?.is_some() {
            return Err("conflicting_profile_credentials");
        }
        return Ok(Target {
            url,
            bearer: if mode == "oauth-bearer" {
                Some(t.clone())
            } else {
                None
            },
            admin: if mode == "local-admin" { Some(t) } else { None },
            profile_admin: mode == "local-admin",
        });
    }
    let url = Url::parse(&ordinary(o, &config()?)?).map_err(|_| "invalid_core_url")?;
    let bearer = token("SERVICE_LASSO_CORE_TOKEN")?;
    let admin = token("SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN")?;
    if (bearer.is_some() || admin.is_some()) && url.scheme() != "https" && !local(&url) {
        return Err("insecure_core_token_transport");
    }
    Ok(Target {
        url,
        bearer,
        admin,
        profile_admin: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn remote_authentication_admission() {
        let read = vec![json!("service-lasso:read")];
        assert!(admit("https://remote.example/prefix", "oauth-bearer", &read).is_ok());
        for (url, mode, scopes) in [
            ("http://remote.example", "oauth-bearer", read.as_slice()),
            ("https://remote.example", "local-admin", read.as_slice()),
            ("https://remote.example", "oauth-bearer", &[][..]),
            (
                "https://u:p@remote.example",
                "oauth-bearer",
                read.as_slice(),
            ),
        ] {
            assert!(admit(url, mode, scopes).is_err());
        }
        assert!(admit("http://[::1]", "local-admin", &[]).is_ok());
        assert_eq!(
            origin("https://remote.example").unwrap(),
            "https://remote.example"
        );
        assert_eq!(
            origin("http://localhost:1234").unwrap(),
            "http://localhost:1234"
        );
    }
}
