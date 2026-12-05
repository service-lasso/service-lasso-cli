export const at = '2026-12-05T12:00:00.000Z';
export const available = { supported: true, available: true, reasonCode: null };
export const unavailable = { supported: false, available: false, reasonCode: 'unsupported_capability' };
export const page = rows => ({ snapshotId: 'snapshot-read', sourceRevision: 'source-read', rows, nextCursor: null, expiresAt: at, truncated: false });
export const envelope = data => ({ contractVersion: 'service-lasso-operator.v2', requestId: 'request-read', generatedAt: at, data });
export const log = { rowId: 'log-1', serviceId: '@demo', stream: 'stdout', runId: 'run-1', time: at, text: 'Captured output', truncated: false };
export const graph = { node: { serviceId: '@demo', role: 'service', presence: 'present', availability: available }, edges: [{ fromServiceId: 'provider', toServiceId: '@demo', kind: 'provider', state: 'satisfied' }], edgeOffset: 0, edgeTotal: 1, complete: true };
export const inbox = { rowId: 'inbox-1', serviceId: '@demo', kind: 'service', source: 'service', severity: 'error', status: 'unread', visibility: 'visible', createdAt: at, summary: 'Lifecycle failed', capabilityIds: [] };
export const queue = { rowId: 'queue-1', serviceId: '@demo', kind: 'failed_check', status: 'open', severity: 'warning', createdAt: at, summary: 'Review failure', planId: null };
export const audit = { rowId: 'audit-1', serviceId: '@demo', actor: 'operator', action: 'service.start', status: 'success', time: at, summary: 'Started', integrity: 'verified' };
export const stack = { observedAt: at, coreUptimeMs: 1000, activeOperations: { scope: 'workspace', count: 0 }, rows: [{ serviceId: '@demo', stackIntent: 'optional', uptimeMs: null, restartCount: null }], incidents: [] };
export const samples = { observedAt: at, windowSeconds: 900, rows: [{ serviceId: '@demo', state: 'configured', samples: [{ at, passed: true, durationMs: 2 }] }] };
const base = { serviceId: '@demo', definitionRevision: 'definition-1', availability: available };
export const forms = {
  config: { ...base, modelEpoch: 'epoch-1', fields: [{ selector: 'enabled', type: 'boolean', value: true, constraints: {}, readonly: true, availability: available }], catalogs: [] },
  setup: { ...base, steps: [{ stepId: 'prepare', description: 'Prepare', rerun: 'manual', definitionRevision: 'definition-1', inputFields: [], status: null, availability: unavailable, expectedRevision: null }] },
  action: { ...base, actions: [{ actionId: 'inspect', description: 'Inspect', definitionRevision: 'definition-1', payloadPolicy: { inline: false, references: false, allowMixed: false, required: false }, inputFields: null, payloadReferences: [], requiredProfile: 'operator', requiredScopes: [], declaredPermission: 'service:read', availability: unavailable, expectedRevision: null }] },
  update: { ...base, availability: unavailable, mode: 'disabled', runningService: 'require-stopped', candidateId: null, checkStatus: 'not_checked', expectedRevision: null },
  removal: { ...base, availability: unavailable, generation: 'generation-1', categories: ['runtime_artifacts', 'config', 'userdata', 'backups', 'logs', 'private_recovery'].map(code => ({ code, disposition: code === 'runtime_artifacts' ? 'unknown' : 'retain' })), expectedRevision: null },
};
