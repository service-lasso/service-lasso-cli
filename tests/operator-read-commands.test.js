import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { envelope, page, log, graph, inbox, queue, audit, stack, samples, forms } from './fixtures/operator-read-values.js';

const cliRoot = fileURLToPath(new URL('..', import.meta.url));
function command(args, url, home) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(cliRoot, 'dist/index.js'), '--core-url', url, 'operator', ...args, '--json'], { env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, SERVICE_LASSO_CORE_TOKEN: '', SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN: '', SERVICE_LASSO_CONNECTION: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = ''; child.stdout.on('data', value => stdout += value); child.stderr.on('data', value => stderr += value);
    child.once('error', reject); child.once('close', code => resolve({ code, stdout, stderr }));
  });
}
test('CLI-93 command registrations forward bounded GET selections and print only closed data', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'cli-93-commands-')); const calls = []; let corrupt = false, denied = false;
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost'); calls.push({ method: request.method, url });
    let data = url.pathname.endsWith('/logs') ? page([log]) : url.pathname.endsWith('/graph') ? page([graph]) : url.pathname.endsWith('/stack-runtime') ? stack : url.pathname.endsWith('/health-check-samples') ? samples : url.pathname.endsWith('/inbox') ? page([inbox]) : url.pathname.endsWith('/queue') ? page([queue]) : url.pathname.endsWith('/audit') ? page([audit]) : Object.entries(forms).find(([kind]) => url.pathname.endsWith('/' + kind + '-form'))?.[1];
    if (corrupt) data = { ...data, details: 'PRIVATE_CORE_SENTINEL' };
    response.writeHead(denied ? 403 : 200, { 'content-type': 'application/json' }); response.end(denied ? 'PRIVATE_CORE_SENTINEL' : JSON.stringify(envelope(data)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const url = 'http://127.0.0.1:' + server.address().port;
  try {
    const inputs = [
      ['logs', '@demo', '--stream', 'stdout', '--search', 'hello world', '--limit', '1', '--cursor', 'opaque:cursor'],
      ...Object.keys(forms).map(kind => ['forms', '@demo', kind]), ['graph', '--limit', '1'], ['stack-runtime', '@demo'], ['health-samples', '@demo'],
      ['inbox', '--service', '@demo', '--filter', 'unread', '--limit', '1'], ['queue', '--service', '@demo'], ['audit', '--service', '@demo', '--action', 'service.start'],
    ];
    for (const input of inputs) { const result = await command(input, url, home); assert.equal(result.code, 0, result.stderr); assert.equal(result.stderr, ''); assert.equal(typeof JSON.parse(result.stdout), 'object'); }
    assert.equal(calls.length, inputs.length); assert.ok(calls.every(call => call.method === 'GET' && call.url.pathname.startsWith('/api/operator/v2/')));
    assert.equal(calls[0].url.searchParams.get('search'), 'hello world'); assert.equal(calls[0].url.searchParams.get('limit'), '1'); assert.equal(calls[0].url.searchParams.get('cursor'), 'opaque:cursor');
    assert.equal(calls.find(call => call.url.pathname.endsWith('/queue')).url.searchParams.get('status'), 'open');
    for (const input of [['graph', '--limit', '11'], ['logs', '@demo', '--limit', '51'], ['forms', '@demo', 'invalid'], ['health-samples', 'same', 'same'], ['logs', '../private'], ['inbox', '--filter', 'invalid']]) { const result = await command(input, url, home); assert.notEqual(result.code, 0); assert.equal(result.stdout, ''); }
    assert.equal(calls.length, inputs.length);
    corrupt = true; const rejected = await command(['graph'], url, home); assert.equal(rejected.code, 1); assert.equal(rejected.stdout, ''); assert.doesNotMatch(rejected.stderr, /PRIVATE_CORE_SENTINEL|details/);
    denied = true; const forbidden = await command(['audit'], url, home); assert.equal(forbidden.code, 1); assert.equal(forbidden.stdout, ''); assert.match(forbidden.stderr, /HTTP 403/); assert.doesNotMatch(forbidden.stderr, /PRIVATE_CORE_SENTINEL/);
  } finally { await new Promise(resolve => server.close(resolve)); await rm(home, { recursive: true, force: true }); }
});
