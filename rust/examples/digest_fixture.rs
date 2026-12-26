//! Ephemeral controlled signature evidence only. No production trust or signing key input.
use ring::{
    rand::SystemRandom,
    signature::{ED25519, Ed25519KeyPair, KeyPair, UnparsedPublicKey},
};
use sha2::{Digest, Sha256};
use std::{
    fs::OpenOptions,
    io::{Read, Write},
    path::Path,
};
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.len() != 2 {
        return Err("fixture arguments required".into());
    }
    let input = Path::new(&args[0]);
    let metadata = input.symlink_metadata()?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > 4096 {
        return Err("invalid fixture input".into());
    }
    let mut payload = Vec::new();
    std::fs::File::open(input)?
        .take(4097)
        .read_to_end(&mut payload)?;
    if payload.is_empty() || payload.len() > 4096 {
        return Err("invalid fixture size".into());
    }
    let random = SystemRandom::new();
    let key =
        Ed25519KeyPair::generate_pkcs8(&random).map_err(|_| "fixture key generation failed")?;
    let signer =
        Ed25519KeyPair::from_pkcs8(key.as_ref()).map_err(|_| "fixture key generation failed")?;
    let signature = signer.sign(&payload);
    let explicit_verifier = UnparsedPublicKey::new(&ED25519, signer.public_key().as_ref());
    explicit_verifier
        .verify(&payload, signature.as_ref())
        .map_err(|_| "fixture signature refused")?;
    let other =
        Ed25519KeyPair::generate_pkcs8(&random).map_err(|_| "fixture key generation failed")?;
    let other =
        Ed25519KeyPair::from_pkcs8(other.as_ref()).map_err(|_| "fixture key generation failed")?;
    assert!(
        UnparsedPublicKey::new(&ED25519, other.public_key().as_ref())
            .verify(&payload, signature.as_ref())
            .is_err()
    );
    let mut changed = payload.clone();
    changed[0] ^= 1;
    assert!(
        explicit_verifier
            .verify(&changed, signature.as_ref())
            .is_err()
    );
    let report = serde_json::json!({"schemaVersion":1,"classification":"generated-qualification-signature-only","algorithm":"Ed25519","productionTrust":false,"payloadSHA256":format!("{:x}",Sha256::digest(&payload)),"publicKey":hex(signer.public_key().as_ref()),"signature":hex(signature.as_ref()),"validSignature":true,"wrongKeyRefused":true,"changedPayloadRefused":true});
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut output = options.open(&args[1])?;
    output.write_all(serde_json::to_string_pretty(&report)?.as_bytes())?;
    println!(
        "PASS generated detached digest signature; wrong key and changed payload refused; no production trust"
    );
    Ok(())
}
fn main() {
    if run().is_err() {
        eprintln!("Controlled digest signature proof refused.");
        std::process::exit(1)
    }
}
