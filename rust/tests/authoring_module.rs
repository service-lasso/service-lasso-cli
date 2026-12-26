type Result<T> = std::result::Result<T, &'static str>;
#[allow(dead_code)]
#[path = "../src/authoring.rs"]
mod authoring;
#[allow(dead_code)]
#[path = "../src/reads.rs"]
mod reads;
#[test]
fn preview_and_identifier_gate() {
    assert!(authoring::validate_id("a").is_err());
    assert!(authoring::validate_id("Bad-id").is_err());
    assert!(authoring::validate_id("valid-id").is_ok());
    let v = authoring::preview("valid-id", std::path::Path::new("example")).unwrap();
    assert_eq!(v["writes"], false);
    assert_eq!(v["template"]["status"], "blocked");
}
#[test]
fn static_completion_and_local_identity_gate() {
    assert!(completion::source("fish").is_err());
    assert!(
        completion::source("bash")
            .unwrap()
            .contains("service/register")
    );
    let args = ["service", "init", "valid-id"].map(String::from);
    assert_eq!(
        authoring::command(&args).unwrap_err(),
        "template_identity_unavailable"
    );
}
#[allow(dead_code)]
#[path = "../src/completion.rs"]
mod completion;
