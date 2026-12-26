"""Hermetic saved/shared profile executable proof. Never reads the user's home."""
import argparse
import http.server
import json
import os
from pathlib import Path
import subprocess
import ssl
import tempfile
import threading

parser = argparse.ArgumentParser()
parser.add_argument('--bin', required=True, type=Path)
binary = str(parser.parse_args().bin.resolve(strict=True))
secret = 'profile-private-credential'
seen = []
mode = 'ok'
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_GET(self):
        seen.append((self.path, self.headers.get('Authorization'), self.headers.get('x-service-lasso-admin-token')))
        self.send_response({'revoked': 401, 'redirect': 302}.get(mode, 200))
        if mode == 'redirect': self.send_header('Location', '/credential-leak')
        self.end_headers()
        self.wfile.write((json.dumps({'ok': True, 'target': self.path}) if mode == 'ok' else secret).encode())
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}'
with tempfile.TemporaryDirectory() as home:
    env = dict(PATH='', HOME=home, USERPROFILE=home, SERVICE_LASSO_API_TOKEN=secret,
               HTTP_PROXY='http://127.0.0.1:1', HTTPS_PROXY='http://127.0.0.1:1')
    def run(args, extra=None, code=None):
        result = subprocess.run([binary, *args, '--json'], env=dict(env, **(extra or {})),
                                cwd=home, capture_output=True, text=True, timeout=8)
        assert secret not in result.stdout + result.stderr, result
        if code:
            assert result.returncode == 1 and not result.stdout and f'[{code}]' in result.stderr, result
        else:
            assert result.returncode == 0, result
            return json.loads(result.stdout)
    run(['connection', 'set', 'local', url])
    config_path = Path(home) / '.service-lasso-cli/config.json'
    assert json.loads(config_path.read_text()) == {'connections': {'local': {'coreUrl': url}}, 'defaultConnection': 'local'}
    if os.name != 'nt': assert config_path.stat().st_mode & 0o777 == 0o600
    run(['config', 'set', 'core-url', 'https://example.test'])
    assert json.loads(config_path.read_text())['connections']['local']['coreUrl'] == url
    assert run(['config', 'get', 'core-url'])['value'] == url
    assert run(['config', 'get', 'core-url'], {'SERVICE_LASSO_CORE_URL': 'https://override.test'})['value'] == 'https://override.test'
    run(['connection', 'set', 'other', url])
    assert run(['connection', 'use', 'other']) == {'name': 'other', 'default': True}
    assert len(run(['connection', 'list'])) == 2
    run(['instance', 'status'])
    assert seen[-1] == ('/api/health', None, None)
    run(['--connection', 'local', 'instance', 'status'], {'SERVICE_LASSO_CORE_TOKEN': secret})
    assert seen[-1][1:] == ('Bearer ' + secret, None)
    # Parent flags use the same inline spelling as Commander, without changing auth authority.
    for inline in ['--connection=local', '--core-url='+url]:
        run([inline, 'instance', 'status'], {'SERVICE_LASSO_CORE_TOKEN': secret})
        assert seen[-1] == ('/api/health', 'Bearer '+secret, None)
    before = len(seen)
    run(['--core-url='+url, '--core-url', url, 'instance', 'status'], code='invalid_options')
    run(['--core-url=http://192.0.2.1', 'instance', 'status'], {'SERVICE_LASSO_CORE_TOKEN': secret}, code='insecure_core_token_transport')
    assert len(seen) == before
    run(['--connection', 'missing', 'instance', 'status'], code='unknown_connection')
    run(['connection', 'set', '../bad', url], code='invalid_connection_name')
    run(['config', 'set', 'core-url', 'http://user:password@example.test'], code='invalid_core_url')
    run(['connection', 'set', 'remote', 'http://192.0.2.1'])
    run(['--connection', 'remote', 'instance', 'status'], {'SERVICE_LASSO_CORE_TOKEN': secret}, 'insecure_core_token_transport')
    profile = Path(home) / 'connections.json'
    document = {'defaultProfile': 'local', 'profiles': {'local': {'url': url + '/prefix', 'tokenEnv': 'PROFILE_SECRET', 'authMode': 'local-admin'}}}
    def write(doc): profile.write_text(json.dumps(doc))
    write(document)
    shared = ['--connections', str(profile)]
    auth = {'PROFILE_SECRET': secret}
    run([*shared, 'instance', 'status'], auth)
    assert seen[-1] == ('/prefix/api/health', None, secret)
    # Shared TUI metadata names literal environment keys, including dots/hyphens.
    document['profiles']['local']['tokenEnv']='PRIVATE-TOKEN.REFERENCE'
    write(document)
    run([*shared, 'instance', 'status'], {'PRIVATE-TOKEN.REFERENCE': secret})
    assert seen[-1] == ('/prefix/api/health', None, secret)
    document['profiles']['local']['tokenEnv']='PROFILE_SECRET'
    write(document)
    run([*shared, '--core-url', url + '/override', 'instance', 'status'], auth)
    assert seen[-1][0] == '/override/api/health'
    run([*shared, 'instance', 'status'], dict(auth, SERVICE_LASSO_API_URL=url + '/environment'))
    assert seen[-1][0] == '/environment/api/health'
    document['profiles']['local']['authMode'] = 'oauth-bearer'
    write(document)
    run([*shared, 'instance', 'status'], auth)
    assert seen[-1] == ('/prefix/api/health', 'Bearer ' + secret, None)
    run([*shared, 'instance', 'status'], dict(auth, SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN=secret), 'conflicting_profile_credentials')
    run([*shared, '--connection', 'local', 'instance', 'status'], auth, 'conflicting_connection_options')
    run([*shared, '--profile', 'missing', 'instance', 'status'], auth, 'invalid_connection_profile')
    run([*shared, 'instance', 'status'], code='invalid_profile_token')
    run([*shared, 'instance', 'status'], {'PROFILE_SECRET': secret+'\n'}, 'invalid_profile_token')
    count = len(seen)
    for mode in ['revoked', 'redirect']:
        run([*shared, 'instance', 'status'], auth, 'core_unreachable' if mode == 'redirect' else 'core_api_error')
        assert len(seen) == count + 1
        count += 1
    mode = 'ok'
    # Every profile is admitted, including unselected entries.
    for candidate in [
        {'url': 'http://192.0.2.1', 'authMode': 'oauth-bearer', 'scopes': ['service-lasso:read']},
        {'url': 'https://remote.test', 'authMode': 'local-admin'},
        {'url': 'https://remote.test', 'authMode': 'oauth-bearer'},
    ]:
        write(dict(document, profiles=dict(document['profiles'], remote=candidate)))
        run([*shared, 'instance', 'status'], auth, 'remote_profile_admission')
    for raw in [b'{"profiles":{},"profiles":{}}', b'{"profiles":{"x":{"url":"http://127.0.0.1","url":"http://127.0.0.1"}}}',
                b'{"profiles":{"x":{"token":"secret"}}}', b'\xff', b' ' * 1048577,
                json.dumps({'profiles': {'x': {'url': url, 'scopes': [1]}}}).encode(),
                json.dumps({'profiles': {'x': {'url': url}}, 'extra': {}}).encode(),
                b'{"profiles":{"x":{"url":"http://127.0.0.1"}}} trailing']:
        profile.write_bytes(raw)
        run([*shared, 'instance', 'status'], auth, 'invalid_connection_profile')
    assert len(seen) == count
    # Exercise real TLS with an untrusted certificate: no request/credential reaches HTTP.
    key, cert = Path(home)/'tls.key', Path(home)/'tls.crt'
    subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
                    '-keyout', str(key), '-out', str(cert), '-days', '1',
                    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1'],
                   check=True, capture_output=True)
    tls = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    tls.socket = context.wrap_socket(tls.socket, server_side=True)
    threading.Thread(target=tls.serve_forever, daemon=True).start()
    write({'profiles': {'default': {'url': 'https://127.0.0.1:'+str(tls.server_port), 'authMode': 'oauth-bearer'}}})
    run([*shared, 'instance', 'status'], code='core_unreachable')
    assert len(seen) == count
    tls.shutdown()
    assert secret not in config_path.read_text() and not list(config_path.parent.glob('*.tmp'))
server.shutdown()
print('PASS: saved config preservation/permissions/precedence; shared local/OAuth headers/base paths; revocation/redirect; remote admission; bounded duplicate-free schema; secret-safe failures')
