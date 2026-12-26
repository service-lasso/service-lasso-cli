"""Build explicit Rust catalog artifacts. No publishing, installation or signing authority."""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import re
import stat
import struct
import subprocess
import tarfile
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
TARGETS = {
    'linux-x64': 'x86_64-unknown-linux-gnu',
    'linux-arm64': 'aarch64-unknown-linux-gnu',
    'win32-x64': 'x86_64-pc-windows-msvc',
    'win32-arm64': 'aarch64-pc-windows-msvc',
    'darwin-x64': 'x86_64-apple-darwin',
    'darwin-arm64': 'aarch64-apple-darwin',
}
MAX_BINARY = 64 * 1024 * 1024

def require(condition, code):
    if not condition:
        raise ValueError(code)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def encoded(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + '\n').encode()

def host():
    system = {'Linux': 'linux', 'Windows': 'win32', 'Darwin': 'darwin'}.get(platform.system())
    machine = os.environ.get('PROCESSOR_ARCHITEW6432', platform.machine()).lower()
    arch = {'amd64': 'x64', 'x86_64': 'x64', 'arm64': 'arm64', 'aarch64': 'arm64'}.get(machine)
    require(system and arch, 'unsupported_host')
    return f'{system}-{arch}'

def plain_path(path, directory=False):
    path = Path(os.path.abspath(path))
    for ancestor in [path, *path.parents]:
        if ancestor.exists() or ancestor.is_symlink():
            require(not ancestor.is_symlink() and not getattr(ancestor.lstat(), 'st_file_attributes', 0) & 0x400, 'redirected_path')
    if directory:
        require(path.is_dir(), 'missing_directory')
    return path

def native(data, target):
    require(target in TARGETS and 64 <= len(data) <= MAX_BINARY, 'invalid_native_target')
    system, arch = target.split('-')
    if system == 'linux':
        require(data[:6] == b'\x7fELF\x02\x01', 'invalid_native_format')
        require(struct.unpack_from('<H', data, 18)[0] == (62 if arch == 'x64' else 183), 'wrong_architecture')
        require(struct.unpack_from('<H', data, 16)[0] in (2, 3), 'invalid_native_format')
    elif system == 'win32':
        require(data[:2] == b'MZ', 'invalid_native_format')
        at = struct.unpack_from('<I', data, 60)[0]
        require(64 <= at <= len(data)-26 and data[at:at+4] == b'PE\0\0', 'invalid_native_format')
        require(struct.unpack_from('<H', data, at+4)[0] == (0x8664 if arch == 'x64' else 0xaa64), 'wrong_architecture')
        require(struct.unpack_from('<H', data, at+24)[0] == 0x20b, 'invalid_native_format')
        require(not struct.unpack_from('<H', data, at+22)[0] & 0x2000, 'invalid_native_format')
    else:
        require(data[:4] == b'\xcf\xfa\xed\xfe', 'invalid_native_format')
        require(struct.unpack_from('<I', data, 4)[0] == (0x01000007 if arch == 'x64' else 0x0100000c), 'wrong_architecture')
        require(struct.unpack_from('<I', data, 12)[0] == 2, 'invalid_native_format')

def tool(words, environment=None):
    result = subprocess.run(words, cwd=ROOT, env=environment, capture_output=True, text=True, timeout=900)
    require(result.returncode == 0, 'build_tool_failed')
    return result.stdout.strip()

def archive(files, target):
    if target.startswith('win32-'):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as bundle:
            for name, data, mode in files:
                info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | mode) << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                bundle.writestr(info, data)
        return stream.getvalue()
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode='w', format=tarfile.USTAR_FORMAT) as bundle:
        for name, data, mode in files:
            info = tarfile.TarInfo(name)
            info.size, info.mode, info.mtime = len(data), mode, 0
            bundle.addfile(info, io.BytesIO(data))
    return gzip.compress(stream.getvalue(), compresslevel=9, mtime=0)

def build(output, version, revision, target, target_dir):
    require(re.fullmatch(r'[0-9a-f]{40}', revision), 'invalid_source_revision')
    require(re.fullmatch(r'[0-9][0-9A-Za-z._+-]{0,95}', version), 'invalid_version')
    require(target in TARGETS and target == host(), 'matching_host_required')
    require(tool(['git', 'rev-parse', 'HEAD']) == revision, 'source_revision_mismatch')
    require(not tool(['git', 'status', '--porcelain']), 'dirty_source')
    output = plain_path(output)
    require(not output.exists(), 'output_exists')
    require(output.parent.is_dir(), 'parent_missing')
    target_dir = plain_path(target_dir)
    environment = dict(os.environ, SERVICE_LASSO_CANDIDATE_VERSION=version, CARGO_INCREMENTAL='0')
    triple = TARGETS[target]
    tool(['cargo', 'build', '--locked', '--release', '--manifest-path', str(ROOT/'rust/Cargo.toml'),
          '--target', triple, '--target-dir', str(target_dir)], environment)
    require(tool(['git', 'rev-parse', 'HEAD']) == revision and not tool(['git', 'status', '--porcelain']), 'source_changed')
    name = 'service-lassoctl.exe' if target.startswith('win32-') else 'service-lassoctl'
    binary = plain_path(target_dir/triple/'release'/name)
    require(binary.is_file() and binary.stat().st_size <= MAX_BINARY, 'invalid_binary')
    data = binary.read_bytes()
    native(data, target)
    with tempfile.TemporaryDirectory(prefix='cli114-version-') as home:
        child_env = {'PATH': '', 'HOME': home, 'USERPROFILE': home, 'SERVICE_LASSO_CANDIDATE_VERSION': 'runtime-must-not-override'}
        for key in ('SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP'):
            if key in os.environ: child_env[key] = os.environ[key]
        result = subprocess.run([str(binary), '--version'], env=child_env, capture_output=True, text=True, timeout=15)
        require(result.returncode == 0 and result.stdout == version+'\n' and not result.stderr, 'built_version_mismatch')
    system, architecture = target.split('-')
    provenance = {'schemaVersion': 2, 'command': 'service-lassoctl', 'version': version,
        'source': {'repository': 'service-lasso/service-lasso-cli', 'commit': revision},
        'implementation': 'rust', 'languageRuntimes': [],
        'executable': {'name': name, 'sha256': digest(data), 'platform': system, 'architecture': architecture},
        'build': {'target': triple, 'rustc': tool(['rustc', '--version']), 'cargoLockSHA256': digest((ROOT/'rust/Cargo.lock').read_bytes())}}
    provenance_bytes = encoded(provenance)
    payload = archive([(name, data, 0o755), ('provenance.json', provenance_bytes, 0o644)], target)
    suffix = 'zip' if system == 'win32' else 'tar.gz'
    asset = f'service-lassoctl-{version}-{target}.{suffix}'
    candidate = {'schemaVersion': 1, 'classification': 'standalone-rust-development-artifact',
        'version': version, 'source': provenance['source'], 'target': target, 'command': name,
        'productionCatalogAdmission': False,
        'assets': [{'name': asset, 'sha256': digest(payload), 'size': len(payload)}],
        'inventory': [{'path': name, 'sha256': digest(data), 'bytes': len(data), 'mode': '0755'},
                      {'path': 'provenance.json', 'sha256': digest(provenance_bytes), 'bytes': len(provenance_bytes), 'mode': '0644'}]}
    candidate_bytes = encoded(candidate)
    output.mkdir(mode=0o700)
    for filename, content in [(asset, payload), ('candidate.json', candidate_bytes),
          ('SHA256SUMS.txt', f'{digest(payload)}  {asset}\n{digest(candidate_bytes)}  candidate.json\n'.encode())]:
        with (output/filename).open('xb') as held: held.write(content)
    return candidate

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--version', required=True)
    parser.add_argument('--source-sha', required=True)
    parser.add_argument('--target', required=True, choices=TARGETS)
    parser.add_argument('--target-dir', type=Path, default=ROOT/'rust/target')
    options = parser.parse_args()
    try:
        print(json.dumps(build(options.output, options.version, options.source_sha, options.target, options.target_dir)))
    except (ValueError, OSError, subprocess.SubprocessError):
        raise SystemExit('Rust artifact packaging refused; verify clean source, target, version and absent output.')
