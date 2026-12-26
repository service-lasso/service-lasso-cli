//! Source-owned snapshots of the declared command tree, checked against Node in CI.
//! Generation never reads user configuration, Core or dynamic identifiers.
pub fn source(shell: &str) -> Result<&'static str, &'static str> {
    match shell {
        "bash" => Ok(include_str!("completion/bash.sh")),
        "zsh" => Ok(include_str!("completion/zsh.sh")),
        "powershell" => Ok(include_str!("completion/powershell.ps1")),
        _ => Err("unsupported_completion_shell"),
    }
}
