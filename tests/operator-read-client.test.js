import test from 'node:test';
import assert from 'node:assert/strict';
import { CoreClient } from '../dist/core-client.js';
import { OPERATOR_RESPONSE_BYTES, parseOperatorJson } from '../dist/operator-read-contract.js';
import { envelope, page, log, graph, inbox, queue, audit, stack, samples, forms } from './fixtures/operator-read-values.js';

const cases = [
  ['logs', core => core.operatorV2Logs('@demo', { stream: 'stdout', search: 'hello world', limit: 1, cursor: 'opaque:cursor' }), page([log]), '/api/operator/v2/services/%40demo/logs?limit=1&cursor=opaque%3Acursor&stream=stdout&search=hello+world'],
  ['graph', core => core.operatorV2Graph({ limit: 1 }), page([graph]), '/api/operator/v2/graph?limit=1'],
  ['stack', core => core.operatorV2StackRuntime(['@demo']), stack, '/api/operator/v2/stack-runtime?serviceId=%40demo'],
  ['samples', core => core.operatorV2HealthSamples(['@demo']), samples, '/api/operator/v2/health-check-samples?serviceId=%40demo'],
  ['inbox', core => core.operatorV2Inbox({ serviceId: '@demo', filter: 'unread', limit: 1 }), page([inbox]), '/api/operator/v2/inbox?limit=1&serviceId=%40demo&filter=unread'],
  ['queue', core => core.operatorV2Queue({ serviceId: '@demo', limit: 1 }), page([queue]), '/api/operator/v2/queue?limit=1&serviceId=%40demo&status=open'],
  ['audit', core => core.operatorV2Audit({ serviceId: '@demo', filter: 'success', action: 'service.start', limit: 1 }), page([audit]), '/api/operator/v2/audit?limit=1&serviceId=%40demo&status=success&action=service.start'],
  ...Object.entries(forms).map(([kind, value]) => ['form-' + kind, core => core.operatorV2Form('@demo', kind), value, '/api/operator/v2/services/%40demo/' + kind + '-form']),
];
for (const [name, call, data, route] of cases) {
  test('CLI-93 closed ' + name + ' reader is GET-only, bounded and exact-route', async () => {
    const requests = [];
    const core = new CoreClient({ baseUrl: 'https://core.example', token: 'synthetic-token', fetch: async (url, init) => { requests.push({ url: String(url), init }); return new Response(JSON.stringify(envelope(data))); } });
    assert.deepEqual(await call(core), data);
    assert.equal(requests.length, 1); assert.equal(requests[0].url, 'https://core.example' + route);
    assert.equal(requests[0].init.method, undefined); assert.equal(requests[0].init.redirect, 'error');
    assert.equal(requests[0].init.headers.authorization, 'Bearer synthetic-token');
    const invalid = structuredClone(data); invalid.PRIVATE_SENTINEL = 'never-print-this';
    const bad = new CoreClient({ baseUrl: 'https://core.example', fetch: async () => new Response(JSON.stringify(envelope(invalid))) });
    await assert.rejects(() => call(bad), error => error.code === 'invalid_core_response' && !String(error).includes('PRIVATE_SENTINEL') && !String(error).includes('never-print-this'));
  });
}

test('CLI-93 rejects malformed envelopes, nested fields, source substitutions and bound violations', async () => {
  const reject = async (data, call = core => core.operatorV2Logs('@demo')) => {
    const core = new CoreClient({ baseUrl: 'https://core.example', fetch: async () => new Response(typeof data === 'string' ? data : JSON.stringify(envelope(data))) });
    await assert.rejects(() => call(core), error => error.code === 'invalid_core_response');
  };
  await reject(page([{ ...log, serviceId: 'different' }]));
  await reject(page([{ ...log, details: 'PRIVATE_SENTINEL' }]));
  await reject(page([{ ...log, text: '界'.repeat(1400) }]));
  await reject({ ...page([log]), nextCursor: 'c'.repeat(129) });
  await reject({ ...page([log]), rows: Array(26).fill(log) });
  await reject(page([{ ...graph, complete: false }]), core => core.operatorV2Graph());
  await reject({ ...stack, rows: [{ ...stack.rows[0], serviceId: 'different' }] }, core => core.operatorV2StackRuntime(['@demo']));
  await reject({ ...samples, rows: [{ ...samples.rows[0], samples: [{ ...samples.rows[0].samples[0], at: '2026-12-05T12:00:01.000Z' }] }] }, core => core.operatorV2HealthSamples(['@demo']));
  await reject({ ...forms.config, fields: [{ ...forms.config.fields[0], value: 'PRIVATE_SENTINEL' }] }, core => core.operatorV2Form('@demo', 'config'));
  await reject({ ...forms.removal, categories: [{ code: 'userdata', disposition: 'eligible_remove' }] }, core => core.operatorV2Form('@demo', 'removal'));
  await reject(JSON.stringify({ ...envelope(page([log])), extra: 'PRIVATE_SENTINEL' }));
  await reject(JSON.stringify(envelope(page([log]))).replace('"data":', '"data":null,"data":'));
  for (const raw of ['{"a":1,"a":2}', '{"nested":{"x":1,"x":2}}', '{"n":9007199254740993}', '\ufeff{}', '{"x":"\\ud800"}', '['.repeat(17) + '0' + ']'.repeat(17)]) assert.throws(() => parseOperatorJson(raw), error => error.code === 'invalid_core_response');
});

test('CLI-93 stops oversized streams, rejects invalid UTF8, and keeps transport/status failures secret-safe', async () => {
  let cancelled = false;
  const oversized = new CoreClient({ baseUrl: 'https://core.example', fetch: async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(OPERATOR_RESPONSE_BYTES + 1)); }, cancel() { cancelled = true; } })) });
  await assert.rejects(() => oversized.operatorV2Graph(), error => error.code === 'invalid_core_response'); assert.equal(cancelled, true);
  const utf8 = new CoreClient({ baseUrl: 'https://core.example', fetch: async () => new Response(new Uint8Array([0xff])) });
  await assert.rejects(() => utf8.operatorV2Graph(), error => error.code === 'invalid_core_response');
  const denied = new CoreClient({ baseUrl: 'https://core.example', fetch: async () => new Response('PRIVATE_SENTINEL', { status: 403 }) });
  await assert.rejects(() => denied.operatorV2Audit(), error => error.code === 'core_api_error' && error.message === 'Core returned HTTP 403.');
  const broken = new CoreClient({ baseUrl: 'https://core.example', fetch: async () => new Response(new ReadableStream({ start(controller) { controller.error(new Error('PRIVATE_SENTINEL')); } })) });
  await assert.rejects(() => broken.operatorV2Graph(), error => error.code === 'core_unreachable' && !String(error).includes('PRIVATE_SENTINEL'));
});

test('CLI-93 invalid selection makes no request and v1 unused adapters are absent', async () => {
  let requests = 0; const core = new CoreClient({ baseUrl: 'https://core.example', fetch: async () => { requests++; return new Response(); } });
  for (const call of [() => core.operatorV2Logs('../private'), () => core.operatorV2Logs('@demo', { limit: 51 }), () => core.operatorV2Graph({ limit: 11 }), () => core.operatorV2Inbox({ filter: 'unknown' }), () => core.operatorV2HealthSamples([]), () => core.operatorV2HealthSamples(['same', 'same']), () => core.operatorV2StackRuntime(Array(26).fill('same')), () => core.operatorV2Form('@demo', 'unknown')]) assert.throws(call, error => error.code === 'invalid_operator_selection');
  assert.equal(requests, 0); for (const name of ['setup', 'serviceHealth', 'serviceDependencies']) assert.equal(core[name], undefined);
});
