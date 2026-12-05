import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolveSharedProfile } from '../dist/connection-profile.js';
import { CoreClient } from '../dist/core-client.js';

async function fixture(body, run) {
  const root = await mkdtemp(join(tmpdir(), 'cli-profile-'));
  const file = join(root, 'connections.json');
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  await writeFile(file, raw);
  try { await run(file); assert.equal(await readFile(file, 'utf8'), raw); }
  finally { await rm(root, { recursive: true, force: true }); }
}
const profile = (url = 'http://127.0.0.1:1234') => ({ defaultProfile: 'local', profiles: { local: { url, tokenEnv: 'PROFILE_SECRET' } } });

test('shared profile preserves TUI selection, precedence and read-only metadata', async () => {
  await fixture({ ...profile(), profiles: { ...profile().profiles, reader: { url: 'https://reader.example/base/', tokenEnv: 'READER_SECRET', authMode: 'oauth-bearer', scopes: ['service-lasso:read'] } } }, async file => {
    const env = { SERVICE_LASSO_CONNECTIONS_CONFIG: file, PROFILE_SECRET: 'local-value', READER_SECRET: 'reader-value', SERVICE_LASSO_CORE_TOKEN: 'legacy-value' };
    assert.deepEqual(await resolveSharedProfile({}, env), { baseUrl: 'http://127.0.0.1:1234', token: 'local-value', authMode: 'local-admin', scopes: [] });
    const reader = await resolveSharedProfile({ profile: 'reader' }, { ...env, SERVICE_LASSO_API_PROFILE: 'local' });
    assert.equal(reader.baseUrl, 'https://reader.example/base');
    assert.equal(reader.token, 'reader-value');
    assert.equal(reader.authMode, 'oauth-bearer');
    assert.equal((await resolveSharedProfile({ profile: 'reader', coreUrl: 'https://flag.example' }, { ...env, SERVICE_LASSO_API_URL: 'https://env.example' })).baseUrl, 'https://flag.example');
    assert.equal((await resolveSharedProfile({}, { ...env, SERVICE_LASSO_API_TOKEN_ENV: 'READER_SECRET' })).token, 'reader-value');
    assert.equal(await resolveSharedProfile({}, { SERVICE_LASSO_CORE_TOKEN: 'legacy-value' }), undefined);
    await assert.rejects(resolveSharedProfile({ connection: 'legacy' }, env), { code: 'conflicting_connection_options' });
  });
});

test('shared profiles validate all metadata before credential reads and reject secret-bearing or ambiguous files', async () => {
  for (const body of [
    { ...profile(), token: 'never-persist-secret' },
    { profiles: { local: { ...profile().profiles.local, token: 'never-persist-secret' } } },
    { profiles: { local: { url: 'http://remote.example', authMode: 'oauth-bearer', scopes: ['service-lasso:read'] } } },
    { profiles: { local: { url: 'https://remote.example', authMode: 'local-admin' } } },
    { profiles: { local: { url: 'https://remote.example', authMode: 'oauth-bearer', scopes: [] } } },
    { profiles: { local: { url: 'http://user:never-persist-secret@localhost' } } },
    { profiles: { local: { url: 'http://localhost/?token=never-persist-secret' } } },
    { profiles: { local: { url: 'http://localhost/#never-persist-secret' } } },
    '{"profiles":{"local":{"url":"http://localhost","url":"http://other"}}}',
    '{"profiles":',
    { profiles: {} },
  ]) await fixture(body, async file => {
    let credentialRead = false;
    const env = { SERVICE_LASSO_CONNECTIONS_CONFIG: file };
    Object.defineProperty(env, 'SERVICE_LASSO_API_TOKEN', { get() { credentialRead = true; return 'never-persist-secret'; } });
    await assert.rejects(resolveSharedProfile({}, env), error => !error.message.includes('never-persist-secret') && !error.message.includes(file));
    assert.equal(credentialRead, false);
  });
  await fixture(profile(), async file => {
    await assert.rejects(resolveSharedProfile({ connections: file, profile: 'unknown' }, {}), { code: 'invalid_connection_profile' });
    await assert.rejects(resolveSharedProfile({ connections: file }, { PROFILE_SECRET: 'bad token' }), { code: 'invalid_profile_token' });
    await assert.rejects(resolveSharedProfile({ connections: file }, {}), { code: 'invalid_profile_token' });
  });
});

test('profile auth modes preserve identity headers, path prefix and redirect refusal', async () => {
  for (const mode of ['local-admin', 'oauth-bearer']) {
    const requests = [];
    await fixture({ defaultProfile: 'p', profiles: { p: { url: 'http://localhost:1234/prefix', tokenEnv: 'PROFILE_SECRET', authMode: mode } } }, async file => {
      const options = await resolveSharedProfile({ connections: file }, { PROFILE_SECRET: 'profile-credential', SERVICE_LASSO_CORE_TOKEN: 'legacy-credential' });
      await new CoreClient({ ...options, fetch: async (url, init) => { requests.push([String(url), init]); return Response.json({ healthy: true }); } }).health();
    });
    const [url, init] = requests[0];
    assert.equal(url, 'http://localhost:1234/prefix/api/health');
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.authorization, mode === 'oauth-bearer' ? 'Bearer profile-credential' : undefined);
    assert.equal(init.headers['x-service-lasso-admin-token'], mode === 'local-admin' ? 'profile-credential' : undefined);
    assert.ok(!JSON.stringify(init).includes('legacy-credential'));
  }
});

test('global --profile reaches the actual CLI client without reading or rewriting legacy config', async () => {
  const seen = [];
  const server = createServer((req, res) => { seen.push({ url: req.url, authorization: req.headers.authorization, admin: req.headers['x-service-lasso-admin-token'] }); res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ healthy: true })); });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  try {
    await fixture(profile(`http://127.0.0.1:${server.address().port}`), async file => {
      const child = spawn(process.execPath, ['dist/index.js', '--connections', file, '--profile', 'local', 'instance', 'status', '--json'], { env: { ...process.env, SERVICE_LASSO_API_URL: '', SERVICE_LASSO_API_TOKEN_ENV: '', SERVICE_LASSO_API_PROFILE: '', SERVICE_LASSO_CONNECTIONS_CONFIG: '', PROFILE_SECRET: 'cli95-env-only', SERVICE_LASSO_CORE_TOKEN: 'ignored-legacy' }, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = ''; child.stdout.on('data', value => { out += value; }); child.stderr.on('data', value => { out += value; });
      const [code] = await once(child, 'close');
      assert.equal(code, 0, out); assert.ok(!out.includes('cli95-env-only') && !out.includes('ignored-legacy'));
    });
    assert.deepEqual(seen, [{ url: '/api/health', authorization: undefined, admin: 'cli95-env-only' }]);
  } finally { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed; }
});


test('shared default and IPv4-mapped loopback match TUI admission without widening remote HTTP', async () => {
  await fixture({ defaultProfile: '  ', profiles: { default: { url: 'http://127.0.0.1', tokenEnv: 'PROFILE_SECRET' } } }, async file => {
    assert.equal((await resolveSharedProfile({ connections: file }, { PROFILE_SECRET: 'profile-value' })).baseUrl, 'http://127.0.0.1');
  });
  for (const host of ['[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '[::ffff:7fff:ffff]']) {
    await fixture(profile('http://' + host + ':1234'), async file => {
      const options = await resolveSharedProfile({ connections: file }, { PROFILE_SECRET: 'profile-value' });
      const requests = [];
      await new CoreClient({ ...options, fetch: async (url, init) => { requests.push([url, init]); return Response.json({}); } }).health();
      assert.equal(requests.length, 1);
      assert.equal(requests[0][1].headers['x-service-lasso-admin-token'], 'profile-value');
      assert.equal(requests[0][1].redirect, 'error');
    });
  }
  for (const host of ['[::ffff:7eff:ffff]', '[::ffff:8000:0]', '[::ffff:192.0.2.1]', '[::7f00:1]', '127.example']) {
    await fixture(profile('http://' + host), async file => {
      await assert.rejects(resolveSharedProfile({ connections: file }, { PROFILE_SECRET: 'profile-value' }), { code: 'remote_profile_admission' });
    });
  }
});


test('literal TUI environment names stay environment-only and reject OS-invalid names', async () => {
  for (const name of ['PROFILE.secret-value', '1PROFILE', 'PROFILE space']) {
    await fixture({ profiles: { default: { url: 'http://localhost', tokenEnv: name } } }, async file => {
      const resolved = await resolveSharedProfile({ connections: file }, { [name]: 'env-only-value' });
      assert.equal(resolved.token, 'env-only-value');
    });
  }
  for (const name of ['BAD=NAME', 'BAD\0NAME', 'é'.repeat(65)]) {
    await fixture(profile(), async file => {
      let read = false;
      const env = {};
      Object.defineProperty(env, name, { get() { read = true; return 'env-only-value'; } });
      await assert.rejects(resolveSharedProfile({ connections: file, tokenEnv: name }, env), { code: 'invalid_connection_profile' });
      assert.equal(read, false);
    });
  }
  await fixture(profile(), async file => {
    await assert.rejects(resolveSharedProfile({ connections: file, tokenEnv: '__proto__' }, {}), { code: 'invalid_profile_token' });
  });
});
