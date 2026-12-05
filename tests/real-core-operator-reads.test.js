import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { pathToFileURL, fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const coreRoot = process.env.SERVICE_LASSO_CORE_DIR;
const expected = process.env.SERVICE_LASSO_CORE_EXPECTED_REVISION;
const cliRoot = fileURLToPath(new URL('..', import.meta.url));
const command = (args, url, home) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, [path.join(cliRoot, 'dist/index.js'), '--core-url', url, 'operator', ...args, '--json'], { env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, SERVICE_LASSO_CORE_TOKEN: '', SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN: '', SERVICE_LASSO_CONNECTION: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = ''; child.stdout.on('data', bytes => stdout += bytes); child.stderr.on('data', bytes => stderr += bytes); child.once('error', reject); child.once('close', code => resolve({ code, stdout, stderr }));
});

test('CLI-93 compiled read commands consume actual exact pinned Core source projections', { skip: !coreRoot }, async () => {
  assert.match(expected ?? '', /^[a-f0-9]{40}$/);
  assert.equal(execFileSync('git', ['-C', coreRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), expected);
  const fromCore = name => import(pathToFileURL(path.join(coreRoot, 'dist', name + '.js')).href);
  const [{ startApiServer }, { upsertOperatorInboxItem }, { upsertOperatorActionItem }, { appendAuditEvent }, { getServiceRuntimeLogPaths }] = await Promise.all([
    fromCore('server/index'), fromCore('runtime/operator/inbox'), fromCore('runtime/operator/action-queue'), fromCore('runtime/audit/store'), fromCore('runtime/operator/logs'),
  ]);
  const root = await mkdtemp(path.join(os.tmpdir(), 'cli-93-real-core-')); const servicesRoot = path.join(root, 'services'), workspaceRoot = path.join(root, 'workspace'), home = path.join(root, 'home');
  const serviceRoot = path.join(servicesRoot, 'read-service'); await mkdir(serviceRoot, { recursive: true }); await mkdir(workspaceRoot); await mkdir(home);
  const manifestPath = path.join(serviceRoot, 'service.json');
  const manifest = JSON.stringify({ id: 'read-service', name: 'Read fixture', description: 'Actual Core read projection fixture', enabled: true, autostart: false, depend_on: ['missing-dependency'], env: { API_TOKEN: 'PRIVATE_CORE_SENTINEL' }, setup: { steps: { prepare: { executable: process.execPath, args: ['-e', '0'], rerun: 'manual' } } }, actions: { inspect: { command: process.execPath, description: 'Inspect' } }, updates: { enabled: false, mode: 'disabled' } });
  await writeFile(manifestPath, manifest);
  const logs = getServiceRuntimeLogPaths(serviceRoot, 'current').logPath; await mkdir(path.dirname(logs), { recursive: true }); await writeFile(logs, JSON.stringify({ level: 'stdout', message: 'CLI captured output token=PRIVATE_CORE_SENTINEL', capturedAt: new Date().toISOString() }) + '\n');
  await upsertOperatorInboxItem(workspaceRoot, { dedupeKey: 'cli-read-failure', title: 'Failure', summary: 'Review lifecycle failure', details: 'PRIVATE_CORE_SENTINEL', type: 'service', source: 'service', severity: 'error', relatedTarget: { serviceId: 'read-service' } });
  await upsertOperatorActionItem(workspaceRoot, { dedupeKey: 'cli-read-queue', title: 'Check', summary: 'Review check', severity: 'warning', source: { kind: 'failed_check', serviceId: 'read-service', reference: null }, evidence: [{ label: 'private', value: 'PRIVATE_CORE_SENTINEL' }] });
  await appendAuditEvent({ workspaceRoot, source: 'runtime', action: 'cli.read.fixture', actor: 'operator', serviceId: 'read-service', outcome: 'success', statusCode: 200, summary: 'Source audit fixture', metadata: { private: 'PRIVATE_CORE_SENTINEL' } });
  const runtime = await startApiServer({ port: 0, servicesRoot, workspaceRoot, autostart: false, monitor: false, updateScheduler: false }); const calls = [];
  runtime.server.on('request', request => calls.push({ method: request.method, path: new URL(request.url, runtime.url).pathname }));
  const read = async args => { const result = await command(args, runtime.url, home); assert.equal(result.code, 0, result.stderr); assert.equal(result.stderr, ''); assert.doesNotMatch(result.stdout, /PRIVATE_CORE_SENTINEL|"details"|"evidence"|"metadata"|"command"/); return JSON.parse(result.stdout); };
  try {
    const logs = await read(['logs', 'read-service', '--search', 'CLI captured', '--limit', '1']); assert.equal(logs.rows.length, 1); assert.match(logs.rows[0].text, /CLI captured output/);
    for (const kind of ['config', 'setup', 'action', 'update', 'removal']) assert.equal((await read(['forms', 'read-service', kind])).serviceId, 'read-service');
    const graph = await read(['graph']); assert.ok(graph.rows.some(group => group.node.presence === 'missing')); assert.ok(graph.rows.some(group => group.edges.some(edge => edge.toServiceId === 'read-service')));
    const stack = await read(['stack-runtime', 'read-service']); assert.equal(stack.rows[0].serviceId, 'read-service'); assert.equal(stack.rows[0].uptimeMs, null);
    const samples = await read(['health-samples', 'read-service']); assert.equal(samples.rows[0].state, 'not_configured'); assert.deepEqual(samples.rows[0].samples, []);
    assert.equal((await read(['inbox', '--service', 'read-service'])).rows[0].kind, 'service');
    assert.equal((await read(['queue', '--service', 'read-service'])).rows[0].kind, 'failed_check');
    assert.equal((await read(['audit', '--service', 'read-service', '--action', 'cli.read.fixture'])).rows[0].action, 'cli.read.fixture');
    assert.ok(calls.length >= 12 && calls.every(call => call.method === 'GET' && call.path.startsWith('/api/operator/v2/')));
    assert.equal(await readFile(manifestPath, 'utf8'), manifest);
  } finally { await runtime.stop(); await rm(root, { recursive: true, force: true }); }
});
