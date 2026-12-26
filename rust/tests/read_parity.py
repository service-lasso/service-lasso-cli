"""Compare actual Node/Rust read executables against one hermetic HTTP contract."""
import argparse
import copy
import http.server
import json
import os
from pathlib import Path
import re
import random
import shutil
import subprocess
import tempfile
import threading
from urllib.parse import urlsplit

parser = argparse.ArgumentParser()
parser.add_argument('--bin', required=True, type=Path)
parser.add_argument('--node', type=Path, default=Path(shutil.which('node') or 'missing-node'))
args = parser.parse_args()
binary, node = str(args.bin.resolve(strict=True)), str(args.node.resolve(strict=True))
repo = Path(__file__).resolve().parents[2]
fixture = json.loads(subprocess.check_output([node, '--input-type=module', '-e',
    "import * as f from './tests/fixtures/operator-read-values.js'; console.log(JSON.stringify({at:f.at,available:f.available,unavailable:f.unavailable,log:f.log,graph:f.graph,inbox:f.inbox,queue:f.queue,audit:f.audit,stack:f.stack,samples:f.samples,forms:f.forms}));"], cwd=repo))
def page(rows):
    return dict(snapshotId='snapshot-read', sourceRevision='source-read', rows=rows,
                nextCursor='opaque:next', expiresAt=fixture['at'], truncated=False)
def envelope(data):
    return dict(contractVersion='service-lasso-operator.v2', requestId='request-read',
                generatedAt=fixture['at'], data=data)
registration = dict(id='sro_'+'a'*32, kind='service_registration', status='completed',
    replayed=False, actorId='actor', repo='owner/repo', tag='v1', sourceCommit='a'*40,
    serviceId='demo', version='1.0.0', createdAt=fixture['at'], completedAt=None, errorCode=None)
health, instance, capabilities = {'service': 'core', 'status': 'ok'}, {'instance': None}, {'features': []}
old = {'services': [{'serviceId': '@demo'}], 'numeric': {'10': 1.0, '2': 1e-6, '0': -0.0, '01': 1e-7, '4294967295': 0.30000000000000004}, 'large': 1e15}
cases = [
    (['instance', 'status'], '/api/health', health, False),
    (['instance', 'inspect'], None, dict(health=health, instance=instance, capabilities=capabilities), False),
    (['operator', 'discovery'], '/api/operator/v2/discovery', old, True),
    (['operator', 'services'], '/api/operator/v2/services', old, True),
    (['service', 'list'], '/api/operator/v2/services', old, True),
    (['operator', 'detail', '@demo'], '/api/operator/v2/services/%40demo', old, True),
    (['operator', 'availability', '@demo'], '/api/operator/v2/services/%40demo/lifecycle-availability', old, True),
    (['operator', 'operation', 'operation-1234'], '/api/operator/v2/operations/operation-1234', {'operation': dict(operationId='operation-1234',actionId='service_start',serviceId='@demo',targets=['@demo'],status='running',phase='executing',outcome=None,correlationId='correlation-1',createdAt=fixture['at'],updatedAt=fixture['at'],expiresAt=fixture['at'],cancellationSupported=False)}, True),
    (['service', 'operation', registration['id']], '/api/operator/operations/'+registration['id'], registration, False),
    (['operator', 'logs', '@demo', '--stream', 'stdout', '--search', 'hello world', '--limit', '1', '--cursor', 'opaque:cursor'],
        '/api/operator/v2/services/%40demo/logs?limit=1&cursor=opaque%3Acursor&stream=stdout&search=hello+world', page([fixture['log']]), True),
    *[(['operator', 'forms', '@demo', kind], '/api/operator/v2/services/%40demo/'+kind+'-form', data, True)
      for kind, data in fixture['forms'].items()],
    (['operator', 'graph', '--limit', '1'], '/api/operator/v2/graph?limit=1', page([fixture['graph']]), True),
    (['operator', 'stack-runtime', '@demo'], '/api/operator/v2/stack-runtime?serviceId=%40demo', fixture['stack'], True),
    (['operator', 'health-samples', '@demo'], '/api/operator/v2/health-check-samples?serviceId=%40demo', fixture['samples'], True),
    (['operator', 'inbox', '--service', '@demo', '--filter', 'unread', '--limit', '1'],
        '/api/operator/v2/inbox?limit=1&serviceId=%40demo&filter=unread', page([fixture['inbox']]), True),
    (['operator', 'queue', '--service', '@demo'], '/api/operator/v2/queue?limit=25&serviceId=%40demo&status=open', page([fixture['queue']]), True),
    (['operator', 'audit', '--service', '@demo', '--filter', 'success', '--action', 'service.start'],
        '/api/operator/v2/audit?limit=25&serviceId=%40demo&status=success&action=service.start', page([fixture['audit']]), True),
]
secret = 'private-parity-secret'
seen, selected, override, status, location = [], None, None, 200, True
class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_GET(self):
        seen.append((self.path, self.headers.get('Authorization')))
        words, route, data, wrapped = selected
        assert route is None or self.path == route, (self.path, route)
        if route is None:
            data = {'/api/health': health, '/api/runtime/instance': instance, '/api/runtime/capabilities': capabilities}[self.path]
        elif words[:2] == ['service', 'operation']:
            data = {'operation': data}
        self.send_response(status)
        if status in [301,302,303,307,308] and location: self.send_header('Location', '/leaked')
        self.end_headers()
        value = override if override is not None else envelope(data) if wrapped else data
        body = value if isinstance(value, bytes) else json.dumps(value, ensure_ascii=False).encode()
        self.wfile.write(body)
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
origin = 'http://127.0.0.1:'+str(server.server_port)
count = 0
with tempfile.TemporaryDirectory() as home:
    environment = dict(PATH='', HOME=home, USERPROFILE=home, XDG_CONFIG_HOME=home,
                       SERVICE_LASSO_CORE_TOKEN=secret, HTTP_PROXY='http://127.0.0.1:1')
    def command(words, rust, flag=True):
        argv = [binary] if rust else [node, str(repo/'dist/index.js')]
        return subprocess.run([*argv, '--core-url', origin, *words, *(['--json'] if flag else [])],
                              env=environment, cwd=home, capture_output=True, timeout=10)
    def compare(case, bad=False, flag=True, code=None):
        global selected, count
        selected = case
        observed = []
        for rust in [False, True]:
            before = len(seen)
            result = command(case[0], rust, flag)
            assert secret.encode() not in result.stdout+result.stderr, result
            assert result.returncode == int(bad), (case[0], rust, result.returncode, result.stderr)
            if bad:
                assert not result.stdout
                found = re.search(rb'Error \[([^]]+)\]', result.stderr)
                assert found, result.stderr
                observed.append((found.group(1), result.stderr))
                if code: assert found.group(1).decode() == code, result.stderr
            else:
                assert not result.stderr, result.stderr
                assert json.loads(result.stdout) == case[2], (case[0], result.stdout)
                observed.append(result.stdout)
            assert len(seen)-before == (3 if case[1] is None else 1)
        assert observed[0] == observed[1], (case[0], observed)
        count += 1
    for case in cases:
        compare(case)
        compare(case, flag=False)
    assert all(auth == 'Bearer '+secret for _, auth in seen)
    # Standard parser defaults can differ from V8 on long decimal rounding.
    generator=random.Random(111)
    packet=b'{"samples":['+','.join('0.'+''.join(str(generator.randrange(10)) for _ in range(25)) for _ in range(1000)).encode()+b']}'
    override=packet
    compare((['instance','status'],'/api/health',json.loads(packet),False))
    override=None
    # Check defaults, empty selections and both cursor-bearing and final pages.
    for case in [
        (['operator', 'logs', '@demo'], '/api/operator/v2/services/%40demo/logs?limit=25&stream=combined', page([]), True),
        (['operator', 'graph'], '/api/operator/v2/graph?limit=10', page([]), True),
        (['operator', 'stack-runtime'], '/api/operator/v2/stack-runtime', dict(fixture['stack'], rows=[]), True),
        (['operator', 'inbox'], '/api/operator/v2/inbox?limit=25&filter=all', page([]), True),
        (['operator', 'queue'], '/api/operator/v2/queue?limit=25&status=open', page([]), True),
        (['operator', 'audit'], '/api/operator/v2/audit?limit=25&status=all', page([]), True),
    ]:
        compare(case)
    # Every supported scalar form type and nullable values survive exact rendering.
    config_case=next(c for c in cases if c[0]==['operator','forms','@demo','config'])
    fields=[dict(selector='count', type='integer', value=7, constraints=dict(minimum=-10,maximum=10), readonly=False, availability=fixture['available']),
            dict(selector='label',type='string',value='界',constraints=dict(maxBytes=8),readonly=True,availability=fixture['available']),
            dict(selector='choice',type='enum',value='one',constraints=dict(values=['one','two']),readonly=True,availability=fixture['available']),
            dict(selector='nullable',type='string',value=None,constraints=dict(maxBytes=8),readonly=True,availability=fixture['unavailable'])]
    extended=dict(config_case[2],fields=fields)
    compare((config_case[0],config_case[1],extended,True))
    for i, bad_value in [(0,11),(0,1.5),(1,'界'*3),(2,'unknown'),(3,'private')]:
        data=copy.deepcopy(extended);data['fields'][i]['value']=bad_value;override=envelope(data)
        compare(config_case,True,code='invalid_core_response')
    override=None
    # Repeated command flags use Commander last-value semantics.
    case=cases[9]
    compare((case[0]+['--limit','2'],case[1].replace('limit=1&','limit=2&'),case[2],True))
    # Every newly closed route rejects missing/extra top-level and nested data.
    for case in cases[9:]:
        for key in case[2]:
            data = copy.deepcopy(case[2]); del data[key]
            override = envelope(data)
            compare(case, True, code='invalid_core_response')
        override = envelope(dict(case[2], privateDetails=secret))
        compare(case, True, code='invalid_core_response')
    log_case = cases[9]
    malformed = [b'\xff', b'\xef\xbb\xbf{}', b'{"x":"\\ud800"}', b'{"n":9007199254740993}',
        b'{"data":{},"data":{}}', b'{"nested":{"x":1,"x":2}}', b'['*17+b'0'+b']'*17,
        b'['+b'0,'*8192+b'0]', b' '*262145]
    packet=json.dumps(envelope(log_case[2])).encode()
    malformed += [packet.replace(b'"data":',b'"data": null, "data":',1),
                  packet.replace(b'"text":',b'"text": "ignored", "text":',1)]
    for raw in malformed:
        override=raw;compare(log_case, True, code='invalid_core_response')
    # Each field is otherwise valid, but the aggregate exceeds the JSON value budget.
    data=copy.deepcopy(config_case[2])
    data['fields']=[dict(selector='field'+str(i),type='enum',value='v0',
        constraints=dict(values=['v'+str(j) for j in range(128)]),readonly=True,
        availability=fixture['available']) for i in range(64)]
    override=envelope(data);compare(config_case,True,code='invalid_core_response')
    # Envelope time, IDs, dates and unknown metadata never reach stdout.
    for key, value in [('requestId', ''), ('requestId', 'x'*129), ('generatedAt', '2026-02-30T00:00:00.000Z'), ('generatedAt', '2026-12-05T24:00:00.000Z')]:
        override=envelope(log_case[2]);override[key]=value
        compare(log_case, True, code='invalid_core_response')
    for mutate in [
        lambda v: v['rows'][0].update(serviceId='other'),
        lambda v: v['rows'][0].update(extra=secret),
        lambda v: v['rows'][0].update(text='界'*1400),
        lambda v: v.update(nextCursor='x'*129),
        lambda v: v.update(rows=v['rows']*2),
        lambda v: v['rows'][0].update(time='2026-12-05T12:00:00Z'),
    ]:
        data=copy.deepcopy(log_case[2]);mutate(data);override=envelope(data)
        compare(log_case, True, code='invalid_core_response')
    for command_name, mutation in [
        ('graph', lambda v: v['rows'][0].update(complete=False)),
        ('graph', lambda v: v.update(truncated=True)),
        ('graph', lambda v: v['rows'][0]['node']['availability'].update(available=True, supported=False)),
        ('stack-runtime', lambda v: v['rows'][0].update(serviceId='other')),
        ('health-samples', lambda v: v['rows'][0]['samples'][0].update(at='2026-12-05T12:00:01.000Z')),
        ('health-samples', lambda v: v['rows'][0]['samples'][0].update(at='2026-12-05T11:44:59.999Z')),
        ('inbox', lambda v: v['rows'][0].update(capabilityIds=['unknown'])),
        ('queue', lambda v: v['rows'][0].update(status='unknown')),
        ('audit', lambda v: v['rows'][0].update(integrity='unknown')),
    ]:
        case=next(c for c in cases if c[0][:2]==['operator',command_name])
        data=copy.deepcopy(case[2]);mutation(data);override=envelope(data)
        compare(case, True, code='invalid_core_response')
    for kind, mutation in [
        ('config', lambda v: v['fields'][0].update(value='invalid')),
        ('config', lambda v: v.update(fields=v['fields']*2)),
        ('setup', lambda v: v['steps'][0].update(expectedRevision='not-null')),
        ('action', lambda v: v['actions'][0]['payloadPolicy'].update(required=True)),
        ('update', lambda v: v.update(expectedRevision='not-null')),
        ('removal', lambda v: v['categories'][1].update(disposition='eligible_remove')),
    ]:
        case=next(c for c in cases if c[0]==['operator','forms','@demo',kind])
        data=copy.deepcopy(case[2]);mutation(data);override=envelope(data)
        compare(case, True, code='invalid_core_response')
    override=secret.encode()
    for status in [401,403,500,300,304,301,302,303,307,308]:
        before=len(seen);compare(log_case, True, code='core_unreachable' if status in [301,302,303,307,308] else 'core_api_error')
        assert len(seen)==before+2  # no credential replay/follow-up request
    status=302;location=False
    compare(log_case,True,code='core_unreachable')
    status=200;override=b''
    compare(log_case,True,code='invalid_core_response')
    compare((['instance','status'],'/api/health',{},False))
    status=200;override=None
    before=len(seen)
    for words in [
        ['operator','logs','../private'], ['operator','logs','CON'],
        ['operator','logs','@demo','--limit','51'], ['operator','graph','--limit','11'],
        ['operator','logs','@demo','--limit','01'], ['operator','forms','@demo','unknown'],
        ['operator','health-samples','same','same'], ['operator','health-samples'],
        ['operator','stack-runtime',*['same']*26], ['operator','inbox','--filter','unknown'],
        ['operator','audit','--action',''], ['operator','queue','--service','PRN'],
        ['operator','operation','bad'], ['service','operation','bad'],
    ]:
        for rust in [False,True]:
            result=command(words,rust)
            assert result.returncode==1 and not result.stdout, (words,rust,result)
            assert secret.encode() not in result.stderr
    assert len(seen)==before
server.shutdown()
print(f'PASS: {len(cases)} read commands and {count} exact Node/Rust stdout or safe failure comparisons; selection/DTO/JSON/time/paging/redirect/token bounds')
