//! Local authoring only. Admission is source-owned; filesystem metadata is not authority.
use flate2::read::MultiGzDecoder;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};
type Result<T> = std::result::Result<T, &'static str>;
const INVALID: &str = "invalid_template_bundle";
const IDENTITY: &str = "template_identity_unavailable";
const METADATA: [&str; 4] = [
    "template-contract.json",
    "template-candidate.json",
    "template-provenance.json",
    "service-template.tar.gz",
];
#[derive(Clone)]
pub struct File {
    pub path: String,
    pub bytes: Vec<u8>,
    pub mode: u32,
}
#[derive(Clone)]
pub struct Admission {
    pub repository: String,
    pub tag: String,
    pub commit: String,
    pub version: String,
    pub contract_digest: String,
    pub contract_sha: String,
    pub archive_sha: String,
    pub catalog: String,
}
pub fn gate() -> Value {
    json!({"repository":"service-lasso/service-template","sourceCommit":"bdeb24b84f97e702372ccbcba0794ce30888ad53","templateVersion":"1.0.0-dev","contractDigest":"05162aa2966c3656d5809050398ebaeba354ee6639f51b047464bc6a383324cb","contractSha256":"95e022bf381deb1096f42a0699c4f8f0cfed996670b9d6f0655792d6e41c0f0e","status":"blocked","blocker":"The current service-template develop contract is a development candidate source, not an accepted immutable template artifact.","requiredArtifact":["immutable tag","published archive SHA-256","published template-contract SHA-256","candidate provenance","accepted catalog identity"]})
}
pub fn validate_id(id: &str) -> Result<()> {
    let b = id.as_bytes();
    if !(2..=64).contains(&b.len())
        || !b[0].is_ascii_lowercase()
        || !b
            .iter()
            .all(|v| v.is_ascii_lowercase() || v.is_ascii_digit() || *v == b'-')
    {
        Err("invalid_service_id")
    } else {
        Ok(())
    }
}
pub fn absolute(path: &Path) -> Result<PathBuf> {
    let p = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir()
            .map_err(|_| "unsafe_scaffold_destination")?
            .join(path)
    };
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => (),
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    Ok(out)
}
pub fn preview(id: &str, directory: &Path) -> Result<Value> {
    validate_id(id)?;
    Ok(
        json!({"directory":absolute(directory)?.to_str().ok_or("unsafe_scaffold_destination")?,"serviceId":id,"dryRun":true,"files":[],"writes":false,"runtimeMutation":false,"template":gate()}),
    )
}
fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn sha(s: &str, n: usize) -> bool {
    s.len() == n
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
fn text<'a>(v: &'a Value, k: &str) -> Result<&'a str> {
    v.get(k).and_then(Value::as_str).ok_or(INVALID)
}
fn closed(v: &Value, keys: &[&str]) -> Result<()> {
    let o = v.as_object().ok_or(INVALID)?;
    if o.len() != keys.len() || o.keys().any(|k| !keys.contains(&k.as_str())) {
        Err(INVALID)
    } else {
        Ok(())
    }
}
fn safe(s: &str) -> bool {
    !s.is_empty()
        && !s.contains('\\')
        && !s.starts_with('/')
        && !s.contains(':')
        && s.split('/').all(|c| !c.is_empty() && c != "." && c != "..")
}
fn bounded(path: &Path, max: u64) -> Result<Vec<u8>> {
    let m = fs::symlink_metadata(path).map_err(|_| INVALID)?;
    if !m.is_file() || m.file_type().is_symlink() || m.len() > max {
        return Err(INVALID);
    }
    let mut b = Vec::new();
    fs::File::open(path)
        .map_err(|_| INVALID)?
        .take(max + 1)
        .read_to_end(&mut b)
        .map_err(|_| INVALID)?;
    if b.len() as u64 > max {
        return Err(INVALID);
    }
    Ok(b)
}
// Reject duplicate fields with the existing bounded JSON parser, including nested objects.
fn metadata(path: &Path) -> Result<(Vec<u8>, Value)> {
    let b = bounded(path, 262144)?;
    let v = crate::reads::parse_json(&b).map_err(|_| INVALID)?;
    Ok((b, v))
}
fn tar_text(b: &[u8]) -> Result<&str> {
    std::str::from_utf8(b.split(|v| *v == 0).next().ok_or(INVALID)?).map_err(|_| INVALID)
}
fn octal(b: &[u8]) -> Result<usize> {
    let s = tar_text(b)?.trim();
    if s.is_empty() || !s.bytes().all(|c| (b'0'..=b'7').contains(&c)) {
        return Err(INVALID);
    }
    usize::from_str_radix(s, 8).map_err(|_| INVALID)
}
fn archive(b: &[u8]) -> Result<BTreeMap<String, File>> {
    let mut tar = Vec::new();
    MultiGzDecoder::new(b)
        .take(64 * 1024 * 1024 + 1)
        .read_to_end(&mut tar)
        .map_err(|_| INVALID)?;
    if tar.len() > 64 * 1024 * 1024 {
        return Err(INVALID);
    }
    let mut out = BTreeMap::new();
    let mut off = 0usize;
    while off < tar.len() {
        let h = tar.get(off..off + 512).ok_or(INVALID)?;
        if h.iter().all(|v| *v == 0) {
            if tar[off..].iter().any(|v| *v != 0) {
                return Err(INVALID);
            }
            break;
        }
        let name = tar_text(&h[..100])?;
        let prefix = tar_text(&h[345..500])?;
        let path = if prefix.is_empty() {
            name.to_owned()
        } else {
            format!("{prefix}/{name}")
        };
        let mode = octal(&h[100..108])?;
        let size = octal(&h[124..136])?;
        if !safe(&path)
            || !matches!(h[156], 0 | 48)
            || !matches!(mode, 0o644 | 0o755)
            || out.contains_key(&path)
        {
            return Err(INVALID);
        }
        let start = off.checked_add(512).ok_or(INVALID)?;
        let end = start.checked_add(size).ok_or(INVALID)?;
        let bytes = tar.get(start..end).ok_or(INVALID)?.to_vec();
        out.insert(
            path.clone(),
            File {
                path,
                bytes,
                mode: mode as u32,
            },
        );
        off = start
            .checked_add(size.checked_add(511).ok_or(INVALID)? / 512 * 512)
            .ok_or(INVALID)?;
    }
    if out.is_empty() {
        return Err(INVALID);
    }
    Ok(out)
}
fn walk(root: &Path, prefix: &str, out: &mut BTreeSet<String>, depth: usize) -> Result<()> {
    if depth > 32 || out.len() > 8192 {
        return Err(INVALID);
    }
    for e in fs::read_dir(root).map_err(|_| INVALID)? {
        let e = e.map_err(|_| INVALID)?;
        let n = e.file_name().into_string().map_err(|_| INVALID)?;
        let p = if prefix.is_empty() {
            n
        } else {
            format!("{prefix}/{n}")
        };
        let m = fs::symlink_metadata(e.path()).map_err(|_| INVALID)?;
        if m.file_type().is_symlink() {
            return Err(INVALID);
        }
        if m.is_dir() {
            walk(&e.path(), &p, out, depth + 1)?
        } else if m.is_file() {
            out.insert(p);
        } else {
            return Err(INVALID);
        }
    }
    Ok(())
}
pub fn load(root: &Path, admissions: &[Admission]) -> Result<Vec<File>> {
    let root = absolute(root)?;
    let (cb, c) = metadata(&root.join(METADATA[0]))?;
    let (_, v) = metadata(&root.join(METADATA[1]))?;
    let (_, p) = metadata(&root.join(METADATA[2]))?;
    let ab = bounded(&root.join(METADATA[3]), 16 * 1024 * 1024)?;
    closed(&c, &["schemaVersion", "contractDigest", "inventory"])?;
    closed(
        &v,
        &[
            "schemaVersion",
            "templateCommit",
            "templateVersion",
            "contractDigest",
            "contractSha256",
            "archiveSha256",
            "releaseTag",
        ],
    )?;
    closed(
        &p,
        &[
            "schemaVersion",
            "templateRepository",
            "templateCommit",
            "templateVersion",
            "contractDigest",
            "catalogIdentity",
            "origin",
        ],
    )?;
    let origin = p.get("origin").ok_or(INVALID)?;
    closed(origin, &["kind"])?;
    let commit = text(&v, "templateCommit")?;
    let version = text(&v, "templateVersion")?;
    let tag = text(&v, "releaseTag")?;
    let cd = text(&v, "contractDigest")?;
    let cs = text(&v, "contractSha256")?;
    let ah = text(&v, "archiveSha256")?;
    if [&c, &v, &p]
        .iter()
        .any(|x| x.get("schemaVersion") != Some(&json!(1)))
        || !sha(commit, 40)
        || !sha(cd, 64)
        || !sha(cs, 64)
        || !sha(ah, 64)
        || text(&c, "contractDigest")? != cd
        || hash(&cb) != cs
        || hash(&ab) != ah
        || version.contains("dev")
        || tag != format!("template-v{version}-{commit}")
        || !version_valid(version)
        || text(&p, "templateRepository")? != "service-lasso/service-template"
        || text(&p, "templateCommit")? != commit
        || text(&p, "templateVersion")? != version
        || text(&p, "contractDigest")? != cd
        || text(origin, "kind")?.is_empty()
        || text(&p, "catalogIdentity")?.is_empty()
    {
        return Err(INVALID);
    }
    let catalog = text(&p, "catalogIdentity")?;
    if !admissions.iter().any(|a| {
        a.repository == "service-lasso/service-template"
            && a.tag == tag
            && a.commit == commit
            && a.version == version
            && a.contract_digest == cd
            && a.contract_sha == cs
            && a.archive_sha == ah
            && a.catalog == catalog
    }) {
        return Err(IDENTITY);
    }
    let inventory = c
        .get("inventory")
        .and_then(Value::as_array)
        .ok_or(INVALID)?;
    if inventory.is_empty() {
        return Err(INVALID);
    }
    let mut archived = archive(&ab)?;
    let mut expected = BTreeSet::new();
    let mut files = Vec::new();
    for row in inventory {
        closed(row, &["path", "sha256", "mode", "bytes"])?;
        let path = text(row, "path")?;
        let digest = text(row, "sha256")?;
        let mode = text(row, "mode")?;
        let size = row.get("bytes").and_then(Value::as_u64).ok_or(INVALID)?;
        if !safe(path)
            || !sha(digest, 64)
            || !matches!(mode, "0644" | "0755")
            || !expected.insert(path.to_owned())
        {
            return Err(INVALID);
        }
        let f = archived.remove(path).ok_or(INVALID)?;
        if f.bytes.len() as u64 != size
            || hash(&f.bytes) != digest
            || f.mode != u32::from_str_radix(mode, 8).map_err(|_| INVALID)?
        {
            return Err(INVALID);
        }
        let payload = bounded(&root.join(path), 64 * 1024 * 1024)?;
        if payload != f.bytes {
            return Err(INVALID);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if fs::symlink_metadata(root.join(path))
                .map_err(|_| INVALID)?
                .permissions()
                .mode()
                & 0o777
                != f.mode
            {
                return Err(INVALID);
            }
        }
        files.push(f)
    }
    if !archived.is_empty() {
        return Err(INVALID);
    }
    let mut found = BTreeSet::new();
    walk(&root, "", &mut found, 0)?;
    if found
        .iter()
        .any(|p| !METADATA.contains(&p.as_str()) && !expected.contains(p))
        || METADATA.iter().any(|p| !found.contains(*p))
    {
        return Err(INVALID);
    }
    Ok(files)
}
fn version_valid(v: &str) -> bool {
    let (base, suffix) = v.split_once('-').map_or((v, None), |(a, b)| (a, Some(b)));
    let n: Vec<_> = base.split('.').collect();
    n.len() == 3
        && n.iter()
            .all(|x| !x.is_empty() && x.bytes().all(|b| b.is_ascii_digit()))
        && suffix.is_none_or(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'))
        })
}
fn write_error(e: std::io::Error, creating: bool) -> &'static str {
    match e.kind() {
        std::io::ErrorKind::AlreadyExists if creating => "confined_writer_destination_exists",
        std::io::ErrorKind::NotFound if creating => "confined_writer_parent_missing",
        std::io::ErrorKind::PermissionDenied => "confined_writer_permission_denied",
        _ => "confined_writer_write_rejected",
    }
}
pub fn materialize(destination: &Path, files: &[File], dry: bool) -> Result<Value> {
    let dest = absolute(destination)?;
    let directory = dest.to_str().ok_or("unsafe_scaffold_destination")?;
    if files.iter().any(|f| !safe(&f.path)) {
        return Err(INVALID);
    }
    if !dry {
        // Reject observable ancestor redirection before any project write.
        // This is a preflight check, not a concurrent rename-resistance claim.
        for ancestor in dest.parent().into_iter().flat_map(Path::ancestors) {
            match fs::symlink_metadata(ancestor) {
                Ok(m) if m.file_type().is_symlink() || !m.is_dir() => {
                    return Err("confined_writer_write_rejected");
                }
                Ok(_) => (),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                Err(e) => return Err(write_error(e, false)),
            }
        }
        fs::create_dir(&dest).map_err(|e| write_error(e, true))?;
        for f in files {
            let p = dest.join(&f.path);
            let parent = p.parent().ok_or(INVALID)?;
            let relative = parent.strip_prefix(&dest).map_err(|_| INVALID)?;
            let mut held = dest.clone();
            for c in relative.components() {
                held.push(c);
                match fs::create_dir(&held) {
                    Ok(()) => (),
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
                    Err(e) => return Err(write_error(e, false)),
                }
                let m = fs::symlink_metadata(&held).map_err(|e| write_error(e, false))?;
                if !m.is_dir() || m.file_type().is_symlink() {
                    return Err("confined_writer_write_rejected");
                }
            }
            let mut options = OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(f.mode);
            }
            let mut out = options.open(p).map_err(|e| write_error(e, false))?;
            out.write_all(&f.bytes).map_err(|e| write_error(e, false))?;
        }
    }
    Ok(
        json!({"directory":directory,"files":files.iter().map(|f|&f.path).collect::<Vec<_>>(),"dryRun":dry}),
    )
}
/// Return local authoring output before resolving any Core target or credential.
pub fn command(args: &[String]) -> Result<Option<Value>> {
    if args.first().map(String::as_str) != Some("service")
        || !matches!(args.get(1).map(String::as_str), Some("template" | "init"))
    {
        return Ok(None);
    }
    if args[1] == "template" {
        if !args[2..].is_empty() && args[2..] != ["--"] {
            return Err("invalid_options");
        }
        return preview("template-preview", Path::new("service-template-preview")).map(Some);
    }
    let mut id = None;
    let mut directory = None;
    let mut name = None;
    let mut root = None;
    let mut dry = false;
    let mut options = true;
    let mut i = 2;
    while i < args.len() {
        let arg = &args[i];
        if options && arg == "--" {
            options = false;
            i += 1;
            continue;
        }
        if !options || !arg.starts_with('-') {
            if id.replace(arg.as_str()).is_some() {
                return Err("invalid_options");
            }
            i += 1;
            continue;
        }
        let (key, inline) = arg
            .split_once('=')
            .map_or((arg.as_str(), None), |(k, v)| (k, Some(v)));
        if key == "--dry-run" && inline.is_none() {
            dry = true;
            i += 1;
            continue;
        }
        let slot = match key {
            "--directory" => &mut directory,
            "--name" => &mut name,
            "--template-root" => &mut root,
            _ => return Err("invalid_options"),
        };
        let value = if let Some(v) = inline {
            v.to_owned()
        } else {
            i += 1;
            args.get(i).ok_or("invalid_options")?.clone()
        };
        *slot = Some(value);
        i += 1;
    }
    let id = id.ok_or("invalid_options")?;
    validate_id(id)?;
    let directory = directory.unwrap_or_else(|| format!("lasso-{id}"));
    if let Some(root) = root {
        let files = load(Path::new(&root), &[])?;
        materialize(Path::new(&directory), &files, dry).map(Some)
    } else if dry {
        preview(id, Path::new(&directory)).map(Some)
    } else {
        Err(IDENTITY)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn packed(entries: &[(&str, u8, u32)]) -> Vec<u8> {
        let mut bytes = Vec::new();
        for (path, kind, mode) in entries {
            let mut h = [0u8; 512];
            h[..path.len()].copy_from_slice(path.as_bytes());
            let mode = format!("{mode:07o}\0");
            h[100..108].copy_from_slice(mode.as_bytes());
            h[124..136].copy_from_slice(b"00000000001\0");
            h[156] = *kind;
            bytes.extend_from_slice(&h);
            bytes.push(b'x');
            bytes.extend_from_slice(&[0; 511]);
        }
        bytes.extend_from_slice(&[0; 1024]);
        let mut g = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        g.write_all(&bytes).unwrap();
        g.finish().unwrap()
    }
    #[test]
    fn bounded_archive_rejects_redirects_duplicates_and_unsafe_entries() {
        assert_eq!(
            archive(&packed(&[("config/example", 48, 0o644)]))
                .unwrap()
                .len(),
            1
        );
        for entries in [
            vec![("../escape", 48, 0o644)],
            vec![("/absolute", 48, 0o644)],
            vec![("C:/escape", 48, 0o644)],
            vec![("linked", 50, 0o644)],
            vec![("config", 53, 0o755)],
            vec![("file", 48, 0o666)],
            vec![("file", 48, 0o644), ("file", 48, 0o644)],
        ] {
            assert!(archive(&packed(&entries)).is_err());
        }
        assert!(archive(b"not gzip").is_err());
        let mut double = packed(&[("first", 48, 0o644)]);
        double.extend_from_slice(&packed(&[("trailing", 48, 0o644)]));
        assert!(archive(&double).is_err());
    }
}
