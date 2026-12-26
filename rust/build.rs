//! Build-time identity only. The running executable never reads a version override.
fn main() {
    println!("cargo:rerun-if-env-changed=SERVICE_LASSO_CANDIDATE_VERSION");
    let version = std::env::var("SERVICE_LASSO_CANDIDATE_VERSION")
        .unwrap_or_else(|_| std::env::var("CARGO_PKG_VERSION").unwrap());
    assert!(
        !version.is_empty()
            && version.len() <= 96
            && version.as_bytes()[0].is_ascii_digit()
            && version
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-+".contains(&b)),
        "invalid build version"
    );
    println!("cargo:rustc-env=SERVICE_LASSO_BUILD_VERSION={version}");
}
