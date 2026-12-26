"""Direct executable HTTP contract proof; child has empty PATH and disposable HOME."""
import argparse
import http.server
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time

parser = argparse.ArgumentParser()
parser.add_argument('--bin', type=Path, required=True)
args = parser.parse_args()
binary = str(args.bin.resolve(strict=True))
secret = 'observer-private-token'
seen = []
mode = 'ok'
data = {'rows': [{'serviceId': 'demo', 'running': 'yes'}]}
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_GET(self):
        seen.append((self.path, self.headers.get('Authorization')))
        if mode == 'timeout': time.sleep(5.5)
        status = {'denied': 403, 'redirect': 302}.get(mode, 200)
        self.send_response(status)
        if mode == 'redirect': self.send_header('Location', '/leaked')
        self.end_headers()
        value = {'contractVersion': 'service-lasso-operator.v2', 'requestId': 'r', 'generatedAt': 'now', 'data': data}
        if self.path == '/api/health': value = {'service': 'service-lasso', 'status': 'ok'}
        body = json.dumps(value).encode()
        if mode == 'bad-envelope': body = b'{}'
        if mode == 'null-data': body = json.dumps(dict(value, data=None)).encode()
        if mode == 'array-data': body = json.dumps(dict(value, data=[])).encode()
        if mode == 'error-data': body = json.dumps(dict(value, data={'error': secret})).encode()
        if mode == 'error-health': body = json.dumps({'error': secret, 'ok': False}).encode()
        if mode == 'bad-json': body = b'not json'
        if mode == 'large': body = b' ' * (1024 * 1024 + 1)
        if mode in ('denied', 'redirect'): body = secret.encode()
        try: self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
origin = 'http://127.0.0.1:' + str(server.server_port)
with tempfile.TemporaryDirectory() as home:
    env = dict(PATH='', HOME=home, SERVICE_LASSO_CORE_TOKEN=secret, HTTP_PROXY='http://127.0.0.1:1')
    def run(words, success=True, url=origin, environment=env, code=None):
        result = subprocess.run([binary, '--core-url', url, *words, '--json'], env=environment,
                                cwd=home, capture_output=True, text=True, timeout=8)
        assert secret not in result.stdout + result.stderr
        assert (result.returncode == 0) == success, (words, result.stderr)
        if success:
            assert json.loads(result.stdout) == ({'service': 'service-lasso', 'status': 'ok'} if words == ['instance', 'status'] else data)
        else:
            assert not result.stdout and result.returncode == 1
            if code: assert '[' + code + ']' in result.stderr
        return result
    routes = [(['instance', 'status'], '/api/health'), (['operator', 'discovery'], '/api/operator/v2/discovery'),
              (['operator', 'services'], '/api/operator/v2/services'), (['operator', 'detail', 'demo'], '/api/operator/v2/services/demo'),
              (['operator', 'availability', 'demo'], '/api/operator/v2/services/demo/lifecycle-availability'),
              (['service', 'list'], '/api/operator/v2/services')]
    for command, route in routes:
        run(command)
        assert seen[-1] == (route, 'Bearer ' + secret)
    run(['operator', 'detail', '@nginx'])
    assert seen[-1][0] == '/api/operator/v2/services/%40nginx'
    for mode, code in [('null-data', 'invalid_core_response'), ('array-data', 'invalid_core_response'), ('error-data', 'invalid_core_response'), ('denied', 'core_api_error'), ('redirect', 'core_unreachable'), ('bad-envelope', 'invalid_core_response'),
                       ('bad-json', 'invalid_core_response'), ('large', 'invalid_core_response'), ('timeout', 'core_unreachable')]:
        count = len(seen)
        run(['operator', 'services'], False, code=code)
        assert len(seen) == count + 1  # redirect cannot replay the credential
    mode = 'ok'
    run(['instance', 'status'], url=origin.replace('127.0.0.1', 'localhost'))
    mode = 'error-health'
    run(['instance', 'status'], False, code='invalid_core_response')
    mode = 'ok'
    count = len(seen)
    for url in ['http://127.0.0.1/x', 'http://127.0.0.1?x', 'http://user:pass@127.0.0.1', 'http://127.0.0.1/dir/..', 'http://127.0.0.1\n', 'http://127.0.0.1/./']:
        run(['operator', 'services'], False, url=url, code='invalid_core_url')
    run(['operator', 'services'], False, url='http://192.0.2.1', code='insecure_core_token_transport')
    for invalid in ['../private', '.', '..', 'bad\\id', 'bad\nid']:
        run(['operator', 'detail', invalid], False, code='invalid_service_id')
    run(['service', 'unsupported', 'demo'], False, code='unknown_command')
    run(['operator', 'services'], False, environment=dict(env, SERVICE_LASSO_CORE_TOKEN=secret+'\n'), code='invalid_core_token')
    assert len(seen) == count
    for flag in ['--help', '--version']:
        assert subprocess.run([binary, flag], env=env, capture_output=True).returncode == 0
    run(['instance', 'status'], False, url='http://127.0.0.1:1', code='core_unreachable')
server.shutdown()
print('PASS: six read routes, empty PATH, token safety, redirects, denial, invalid inputs, JSON, envelope, size, timeout and connection failures')
