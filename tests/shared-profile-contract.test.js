import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, writeFile, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomBytes } from 'node:crypto';
const run = promisify(execFile);
const coreRoot = process.env.SERVICE_LASSO_CORE_DIR;
const coreRevision = process.env.SERVICE_LASSO_CORE_EXPECTED_REVISION;
// Explicit disposable TUI clone: this test owns only its temporary probe directory.
const tuiRoot = process.env.SERVICE_LASSO_SHARED_PROFILE_TUI_PROBE_ROOT;
const go = process.env.SERVICE_LASSO_GO;

test('one read-only profile selects the same actual Core through CLI and the original TUI resolver/client', { skip: !coreRoot || !coreRevision || !tuiRoot || !go }, async () => {
  assert.equal(execFileSync('git', ['-C', coreRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), coreRevision);
  assert.equal(execFileSync('git', ['-C', tuiRoot, 'status', '--porcelain'], { encoding: 'utf8' }).trim(), '');
  const root = await mkdtemp(join(tmpdir(), 'cli95-contract-'));
  const probe = join(tuiRoot, 'cmd', 'shared-profile-contract-probe');
  const keys = ['SERVICE_LASSO_LOCAL_ADMIN_TOKEN', 'SERVICE_LASSO_INSTANCE_REGISTRY_PATH', 'SERVICE_LASSO_HOST_PORT_REGISTRY_PATH'];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const token = randomBytes(32).toString('hex');
  let server;
  let probeCreated = false;
  try {
    await mkdir(join(root, 'services', 'shared-profile-target'), { recursive: true });
    await writeFile(join(root, 'services', 'shared-profile-target', 'service.json'), JSON.stringify({ id: 'shared-profile-target', name: 'Shared profile target', description: 'Owned Core contract fixture', enabled: true, autostart: false }), { mode: 0o600 });
    process.env.SERVICE_LASSO_LOCAL_ADMIN_TOKEN = token;
    process.env.SERVICE_LASSO_INSTANCE_REGISTRY_PATH = join(root, 'instances.json');
    process.env.SERVICE_LASSO_HOST_PORT_REGISTRY_PATH = join(root, 'ports.json');
    const { startApiServer } = await import(pathToFileURL(join(coreRoot, 'dist/server/index.js')).href);
    server = await startApiServer({ port: 0, servicesRoot: join(root, 'services'), workspaceRoot: join(root, 'workspace'), autostart: false, noAutostart: true });
    const file = join(root, 'connections.json');
    const contents = JSON.stringify({ defaultProfile: 'shared', profiles: { shared: { url: server.url, tokenEnv: 'SHARED.CORE-CREDENTIAL', authMode: 'local-admin' } } });
    await writeFile(file, contents, { mode: 0o600 });
    const env = { ...process.env, SERVICE_LASSO_API_URL: '', SERVICE_LASSO_API_TOKEN_ENV: '', SERVICE_LASSO_API_PROFILE: '', SERVICE_LASSO_CONNECTIONS_CONFIG: '', 'SHARED.CORE-CREDENTIAL': token, SERVICE_LASSO_CORE_URL: 'http://127.0.0.1:1', SERVICE_LASSO_CORE_TOKEN: 'ignored-legacy', GOWORK: 'off' };
    const cli = await run(process.execPath, ['dist/index.js', '--connections', file, '--profile', 'shared', 'operator', 'services', '--json'], { cwd: resolve(), env, timeout: 15000 });
    await mkdir(probe);
    probeCreated = true;
    await copyFile(new URL('./fixtures/shared-profile-probe.go.txt', import.meta.url), join(probe, 'main.go'));
    const tui = await run(go, ['run', './cmd/shared-profile-contract-probe', file, 'shared'], { cwd: tuiRoot, env, timeout: 120000, maxBuffer: 1024 * 1024 });
    const cliIds = JSON.parse(cli.stdout).rows.map(row => row.serviceId);
    const tuiResult = JSON.parse(tui.stdout);
    assert.equal(tuiResult.profile, 'shared');
    assert.deepEqual(tuiResult.rows.map(row => row.serviceId), cliIds);
    assert.deepEqual(cliIds, ['shared-profile-target']);
    assert.equal(await readFile(file, 'utf8'), contents);
    assert.ok(![cli.stdout, cli.stderr, tui.stdout, tui.stderr, contents].some(value => value.includes(token)));
    const identity = await fetch(server.url + '/api/runtime/security', { headers: { 'x-service-lasso-admin-token': token } }).then(response => response.json());
    assert.equal(identity.auth.actor.kind, 'local-token');
  } finally {
    await server?.stop();
    if (probeCreated) await rm(probe, { recursive: true, force: true });
    for (const key of keys) { if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key]; }
    await rm(root, { recursive: true, force: true });
    assert.equal(execFileSync('git', ['-C', tuiRoot, 'status', '--porcelain'], { encoding: 'utf8' }).trim(), '');
  }
});
