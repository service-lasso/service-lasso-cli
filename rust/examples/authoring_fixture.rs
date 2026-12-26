//! Controlled proof executable, never a production catalog or ordinary CLI admission.
#[allow(dead_code)]
#[path = "../src/authoring.rs"]
mod authoring;
#[allow(dead_code)]
#[path = "../src/reads.rs"]
mod reads;
type Result<T> = std::result::Result<T, &'static str>;
fn run() -> Result<()> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.len() != 3 {
        return Err("invalid_options");
    }
    let v: serde_json::Value =
        serde_json::from_str(include_str!("../tests/fixtures/template-admission.json")).unwrap();
    let s = |k: &str| v[k].as_str().unwrap().to_owned();
    let admission = authoring::Admission {
        repository: s("repository"),
        tag: s("tag"),
        commit: s("commit"),
        version: s("templateVersion"),
        contract_digest: s("contractDigest"),
        contract_sha: s("contractSha256"),
        archive_sha: s("archiveSha256"),
        catalog: s("catalogIdentity"),
    };
    let files = authoring::load(std::path::Path::new(&args[0]), &[admission])?;
    let result = authoring::materialize(std::path::Path::new(&args[1]), &files, args[2] == "dry")?;
    println!("{}", serde_json::to_string_pretty(&result).unwrap());
    Ok(())
}
fn main() {
    if let Err(code) = run() {
        eprintln!("Error [{code}]");
        std::process::exit(1)
    }
}
