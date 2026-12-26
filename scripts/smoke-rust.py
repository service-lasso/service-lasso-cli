"""Verify exact Rust archive identity and run its held payload without Node or Go."""
import argparse
import gzip
import hashlib
import http.server
import importlib.util
import io
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import threading
import zipfile

sys.dont_write_bytecode = True
SPEC = importlib.util.spec_from_file_location('rust_package', Path(__file__).with_name('package-rust.py'))
package = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(package)
require, digest = package.require, package.digest

def bounded(path, maximum):
    path = package.plain_path(path)
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_size <= maximum, 'invalid_artifact_file')
    with path.open('rb') as held: data = held.read(maximum+1)
    require(len(data) <= maximum, 'artifact_size_limit')
    return data

def decode(data):
    def object_(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'duplicate_metadata')
            result[key] = value
        return result
    def invalid(_): raise ValueError('invalid_number')
    return json.loads(data.decode('utf8'), object_pairs_hook=object_, parse_constant=invalid)

def closed(value, keys):
    require(isinstance(value, dict) and set(value) == set(keys), 'invalid_metadata_shape')

def tar_files(payload):
    with gzip.GzipFile(fileobj=io.BytesIO(payload)) as stream:
        data = stream.read(package.MAX_BINARY+1024*1024+1)
    require(len(data) <= package.MAX_BINARY+1024*1024, 'archive_size_limit')
    files, at = {}, 0
    def octal(raw):
        raw = raw.rstrip(b'\0 ').lstrip(b' ')
        require(raw and all(48 <= b <= 55 for b in raw), 'invalid_tar_header')
        return int(raw, 8)
    while at < len(data):
        header = data[at:at+512]
        require(len(header) == 512, 'truncated_archive')
        if not any(header):
            require(not any(data[at:]), 'trailing_archive_data')
            break
        require(header[156] in (0, 48) and not any(header[345:500]), 'unsafe_archive_entry')
        require(header[257:263] == b'ustar\0', 'invalid_tar_header')
        require(octal(header[148:156]) == sum(header[:148])+8*32+sum(header[156:]), 'invalid_tar_checksum')
        name = header[:100].split(b'\0', 1)[0].decode('utf8')
        size, mode = octal(header[124:136]), octal(header[100:108])
        require(name not in files and len(files) < 2 and size <= package.MAX_BINARY, 'unsafe_archive_entry')
        start, end = at+512, at+512+size
        require(end <= len(data), 'truncated_archive')
        files[name] = (data[start:end], mode)
        at = start + ((size+511)//512)*512
    return files

def archive_files(payload, target):
    if not target.startswith('win32-'):
        return tar_files(payload)
    files = {}
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        require(len(archive.infolist()) == 2, 'unsafe_archive_entry')
        for info in archive.infolist():
            mode = info.external_attr >> 16
            require(info.filename not in files and not info.is_dir() and not info.flag_bits & 1
                    and stat.S_ISREG(mode) and info.file_size <= package.MAX_BINARY, 'unsafe_archive_entry')
            with archive.open(info) as held: data = held.read(package.MAX_BINARY+1)
            require(len(data) == info.file_size and len(data) <= package.MAX_BINARY, 'archive_size_limit')
            files[info.filename] = (data, stat.S_IMODE(mode))
    return files

def verify(directory, version, revision, target, expected_hash):
    require(target in package.TARGETS and re.fullmatch(r'[0-9a-f]{64}', expected_hash)
            and re.fullmatch(r'[0-9a-f]{40}', revision)
            and re.fullmatch(r'[0-9][0-9A-Za-z._+-]{0,95}', version), 'invalid_expected_identity')
    directory = package.plain_path(directory, directory=True)
    raw = bounded(directory/'candidate.json', 65536)
    candidate = decode(raw)
    closed(candidate, ['schemaVersion', 'classification', 'version', 'source', 'target', 'command', 'productionCatalogAdmission', 'assets', 'inventory'])
    require(type(candidate['schemaVersion']) is int and candidate['schemaVersion'] == 1 and candidate['classification'] == 'standalone-rust-development-artifact'
            and candidate['productionCatalogAdmission'] is False and candidate['version'] == version
            and candidate['target'] == target, 'candidate_identity_mismatch')
    closed(candidate['source'], ['repository', 'commit'])
    require(candidate['source'] == {'repository': 'service-lasso/service-lasso-cli', 'commit': revision}, 'source_identity_mismatch')
    name = 'service-lassoctl.exe' if target.startswith('win32-') else 'service-lassoctl'
    suffix = 'zip' if target.startswith('win32-') else 'tar.gz'
    asset = f'service-lassoctl-{version}-{target}.{suffix}'
    require(candidate['command'] == name and isinstance(candidate['assets'], list) and len(candidate['assets']) == 1, 'candidate_inventory_mismatch')
    row = candidate['assets'][0]
    closed(row, ['name', 'sha256', 'size'])
    require(row['name'] == asset and row['sha256'] == expected_hash and type(row['size']) is int and row['size'] > 0, 'archive_identity_mismatch')
    payload = bounded(directory/asset, 128*1024*1024)
    require(digest(payload) == expected_hash and len(payload) == row['size'], 'archive_digest_mismatch')
    require(bounded(directory/'SHA256SUMS.txt', 4096) == f'{expected_hash}  {asset}\n{digest(raw)}  candidate.json\n'.encode(), 'checksum_manifest_mismatch')
    files = archive_files(payload, target)
    require(set(files) == {name, 'provenance.json'}, 'archive_inventory_mismatch')
    require(isinstance(candidate['inventory'], list) and len(candidate['inventory']) == 2, 'candidate_inventory_mismatch')
    expected_names = set()
    for member in candidate['inventory']:
        closed(member, ['path', 'sha256', 'bytes', 'mode'])
        filename = member['path']
        require(filename in files and filename not in expected_names, 'candidate_inventory_mismatch')
        expected_names.add(filename)
        data, mode = files[filename]
        require(digest(data) == member['sha256'] and type(member['bytes']) is int and len(data) == member['bytes']
                and member['mode'] == ('0755' if filename == name else '0644')
                and mode == int(member['mode'], 8), 'payload_identity_mismatch')
    package.native(files[name][0], target)
    provenance = decode(files['provenance.json'][0])
    closed(provenance, ['schemaVersion', 'command', 'version', 'source', 'implementation', 'languageRuntimes', 'executable', 'build'])
    require(type(provenance['schemaVersion']) is int and provenance['schemaVersion'] == 2 and provenance['command'] == 'service-lassoctl'
            and provenance['version'] == version and provenance['source'] == candidate['source']
            and provenance['implementation'] == 'rust' and provenance['languageRuntimes'] == [], 'provenance_identity_mismatch')
    closed(provenance['executable'], ['name', 'sha256', 'platform', 'architecture'])
    system, arch = target.split('-')
    require(provenance['executable'] == {'name': name, 'sha256': digest(files[name][0]), 'platform': system, 'architecture': arch}, 'executable_identity_mismatch')
    closed(provenance['build'], ['target', 'rustc', 'cargoLockSHA256'])
    require(provenance['build']['target'] == package.TARGETS[target]
            and isinstance(provenance['build']['rustc'], str) and provenance['build']['rustc'].startswith('rustc ')
            and isinstance(provenance['build']['cargoLockSHA256'], str)
            and re.fullmatch(r'[0-9a-f]{64}', provenance['build']['cargoLockSHA256']), 'build_identity_mismatch')
    return candidate, files

def extract(files, destination):
    destination = package.plain_path(destination)
    destination.mkdir(mode=0o700)
    for name, (data, mode) in files.items():
        require(name in ('service-lassoctl', 'service-lassoctl.exe', 'provenance.json'), 'unsafe_archive_entry')
        with (destination/name).open('xb') as held: held.write(data)
        (destination/name).chmod(mode)
    return destination

def run_smoke(directory, version, revision, target, expected_hash):
    require(target == package.host(), 'matching_host_required')
    candidate, files = verify(directory, version, revision, target, expected_hash)
    with tempfile.TemporaryDirectory(prefix='cli114-extracted-') as home:
        home = Path(home).resolve()
        installed = extract(files, home/'installed')
        program = installed/candidate['command']
        environment = {'PATH': '', 'HOME': str(home), 'USERPROFILE': str(home), 'SERVICE_LASSO_CANDIDATE_VERSION': 'cannot-spoof-runtime'}
        for key in ('SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP'):
            if key in os.environ: environment[key] = os.environ[key]
        def invoke(words):
            result = subprocess.run([str(program), *words], env=environment, cwd=home, capture_output=True, text=True, timeout=15)
            require(result.returncode == 0 and not result.stderr, 'native_smoke_failed')
            return result.stdout
        require(invoke(['--version']) == version+'\n', 'native_version_mismatch')
        require(f'service-lassoctl {version}' in invoke(['--help']), 'native_help_mismatch')
        require('complete -F' in invoke(['completion', 'bash']), 'native_completion_mismatch')
        require(decode(invoke(['service', 'init', 'archive-smoke', '--dry-run']).encode())['writes'] is False, 'native_authoring_mismatch')
        seen = []
        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_): pass
            def do_GET(self):
                seen.append((self.path, self.headers.get('Authorization')))
                self.send_response(200); self.end_headers(); self.wfile.write(b'{"ok":true}')
        server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            environment['SERVICE_LASSO_CORE_TOKEN'] = 'private-generated-smoke-token'
            require(decode(invoke(['--core-url', f'http://127.0.0.1:{server.server_port}', 'instance', 'status', '--json']).encode()) == {'ok': True}, 'native_read_mismatch')
            require(seen == [('/api/health', 'Bearer private-generated-smoke-token')], 'native_request_mismatch')
        finally: server.shutdown(); server.server_close()
        require(not (home/'lasso-archive-smoke').exists(), 'unexpected_authoring_write')
    return {'classification': 'direct-extracted-rust-artifact', 'target': target, 'version': version,
            'sourceRevision': revision, 'archiveSHA256': expected_hash, 'nodeOnPath': False, 'goOnPath': False}

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--directory', required=True, type=Path)
    parser.add_argument('--expected-version', required=True)
    parser.add_argument('--expected-source-sha', required=True)
    parser.add_argument('--expected-target', required=True, choices=package.TARGETS)
    parser.add_argument('--expected-archive-sha256', required=True)
    options = parser.parse_args()
    try:
        print(json.dumps(run_smoke(options.directory, options.expected_version, options.expected_source_sha,
                                   options.expected_target, options.expected_archive_sha256)))
    except (ValueError, OSError, subprocess.SubprocessError, EOFError, zipfile.BadZipFile, TypeError, KeyError, RecursionError):
        raise SystemExit('Rust artifact smoke refused; verify explicit archive, metadata and host identity.')
