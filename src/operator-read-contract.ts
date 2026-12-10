import { CliError } from "./errors.js";

export const OPERATOR_RESPONSE_BYTES = 262144;
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export interface OperatorAvailability { supported: boolean; available: boolean; reasonCode: string | null }
export interface OperatorPage<T> { snapshotId: string; sourceRevision: string; rows: T[]; nextCursor: string | null; expiresAt: string; truncated: boolean }
export interface OperatorLogRow { rowId: string; serviceId: string; stream: string; runId: string; time: string; text: string; truncated: boolean }
export interface OperatorGraphGroup { node: { serviceId: string; role: string; presence: string; availability: OperatorAvailability }; edges: Array<{ fromServiceId: string; toServiceId: string; kind: string; state: string }>; edgeOffset: number; edgeTotal: number; complete: boolean }
export interface OperatorInboxRow { rowId: string; serviceId: string; kind: string; source: string; severity: string; status: string; visibility: string; createdAt: string; summary: string; capabilityIds: string[] }
export interface OperatorQueueRow { rowId: string; serviceId: string; kind: string; status: string; severity: string; createdAt: string; summary: string; planId: string | null }
export interface OperatorAuditRow { rowId: string; serviceId: string; actor: string; action: string; status: string; time: string; summary: string; integrity: string }
export interface OperatorStackFrame { observedAt: string; coreUptimeMs: number | null; activeOperations: { scope: string; count: number } | null; rows: Array<{ serviceId: string; stackIntent?: string; uptimeMs: number | null; restartCount: number | null }>; incidents: Array<{ at: string; serviceId: string; kind: string }> | null }
export interface OperatorSampleFrame { observedAt: string; windowSeconds: number; rows: Array<{ serviceId: string; state: string; samples: Array<{ at: string; passed: boolean; durationMs: number }> }> }
export type OperatorFormKind = "config" | "setup" | "action" | "update" | "removal";
export interface OperatorField { selector: string; type: string; value: JsonValue; constraints: { [key: string]: JsonValue }; readonly: boolean; availability: OperatorAvailability }
export interface OperatorConfigForm { serviceId: string; definitionRevision: string; modelEpoch: string; fields: OperatorField[]; catalogs: never[]; availability: OperatorAvailability }
export interface OperatorSetupForm { serviceId: string; definitionRevision: string; steps: Array<{ stepId: string; description: string; rerun: string; definitionRevision: string; inputFields: never[]; status: string | null; availability: OperatorAvailability; expectedRevision: string | null }>; availability: OperatorAvailability }
export interface OperatorActionForm { serviceId: string; definitionRevision: string; actions: Array<{ actionId: string; description: string; definitionRevision: string; payloadPolicy: { inline: boolean; references: boolean; allowMixed: boolean; required: boolean }; inputFields: null; payloadReferences: Array<{ payloadRef: string | null; label: string; availability: OperatorAvailability }>; requiredProfile: string; requiredScopes: string[]; declaredPermission: string; availability: OperatorAvailability; expectedRevision: string | null }>; availability: OperatorAvailability }
export interface OperatorUpdateForm { serviceId: string; definitionRevision: string; mode: string; runningService: string; candidateId: string | null; checkStatus: string; availability: OperatorAvailability; expectedRevision: string | null }
export interface OperatorRemovalForm { serviceId: string; definitionRevision: string; generation: string; categories: Array<{ code: string; disposition: string }>; availability: OperatorAvailability; expectedRevision: string | null }
export type OperatorForm = OperatorConfigForm | OperatorSetupForm | OperatorActionForm | OperatorUpdateForm | OperatorRemovalForm;

export function invalidOperatorResponse(): never { throw new CliError("invalid_core_response", "Core returned an invalid operator/v2 response."); }
export function operatorInput(message = "Invalid operator read selection."): never { throw new CliError("invalid_operator_selection", message); }
export function operatorText(value: unknown, bytes: number): value is string { return typeof value === "string" && Buffer.byteLength(value) <= bytes && !/[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value); }
export function operatorId(value: unknown): value is string { return operatorText(value, 128) && value.length > 0; }
export function operatorServiceId(value: unknown): value is string { return operatorId(value) && /^@?[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) && !value.endsWith(".") && !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(value.replace(/^@/, "")); }
function check(condition: unknown): asserts condition { if (!condition) invalidOperatorResponse(); }
function exact(value: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value));
  const row = value as Record<string, unknown>;
  check(keys.every(key => Object.hasOwn(row, key)) && Object.keys(row).every(key => keys.includes(key) || optional.includes(key)));
  return row;
}
function list(value: unknown, max: number): unknown[] { check(Array.isArray(value) && value.length <= max); return value; }
function one(value: unknown, values: readonly string[]): boolean { return typeof value === "string" && values.includes(value); }
function integer(value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): value is number { return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum; }
function nullableInteger(value: unknown): boolean { return value === null || integer(value); }
function nullableId(value: unknown): boolean { return value === null || operatorId(value); }
function utc(value: unknown): value is string { return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value; }
function uniqueStrings(value: unknown, max: number, allowed?: readonly string[]): string[] { const rows = list(value, max); check(rows.every(item => operatorId(item) && (!allowed || allowed.includes(item))) && new Set(rows).size === rows.length); return rows as string[]; }
const reasons = ["authentication_required", "permission_denied", "confirmation_required", "binding_stale", "revision_conflict", "source_unavailable", "source_corrupt", "dependency_blocked", "ownership_unknown", "storage_unavailable", "no_mutation_required", "service_running", "service_protected", "service_has_dependents", "platform_unsupported"];
function availability(value: unknown): OperatorAvailability {
  const row = exact(value, ["supported", "available", "reasonCode"]);
  check(typeof row.supported === "boolean" && typeof row.available === "boolean");
  check(row.available ? row.supported && row.reasonCode === null : row.supported ? one(row.reasonCode, reasons) : row.reasonCode === "unsupported_capability");
  return row as unknown as OperatorAvailability;
}
const scopes = ["service-lasso:read", "service-lasso:logs:read", "service-lasso:audit:read", "service-lasso:lifecycle:write", "service-lasso:config:write", "service-lasso:update:write", "service-lasso:runtime:admin"];
const capabilities = ["read_overview", "read_detail", "read_graph", "read_variables", "read_endpoints", "read_health_history", "read_inbox", "read_queue", "read_audit", "read_logs", "config_patch", "setup_step_run", "declared_action_run", "update_check", "update_download", "update_install", "service_start", "service_stop", "service_restart", "service_install", "service_configure", "service_remove_retain_data", "inbox_mark_read", "inbox_set_visibility", "queue_acknowledge", "queue_defer", "queue_plan_execute", "service_meta_read", "service_meta_patch", "service_reload"];

export async function readBoundedOperatorBody(response: Response): Promise<string> {
  if (!response.body) invalidOperatorResponse();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = []; let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > OPERATOR_RESPONSE_BYTES) { void reader.cancel().catch(() => undefined); invalidOperatorResponse(); }
      chunks.push(chunk.value);
    }
    try { return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks, bytes)); }
    catch { return invalidOperatorResponse(); }
  } finally { reader.releaseLock(); }
}

// Scan the bounded JSON grammar before JSON.parse can erase duplicate keys.
export function parseOperatorJson(text: string): unknown {
  check(Buffer.byteLength(text) <= OPERATOR_RESPONSE_BYTES);
  let offset = 0, values = 0;
  const whitespace = () => { while (/[ \t\r\n]/.test(text[offset] ?? "")) offset++; };
  const string = (): string => {
    const start = offset++; let escaped = false;
    while (offset < text.length) {
      const character = text[offset++];
      if (escaped) { escaped = false; continue; }
      if (character === "\\") { escaped = true; continue; }
      if (character === '"') {
        let result: unknown; try { result = JSON.parse(text.slice(start, offset)); } catch { invalidOperatorResponse(); }
        check(typeof result === "string" && Buffer.byteLength(result) <= 32768 && !/\p{Cs}/u.test(result)); return result;
      }
    }
    return invalidOperatorResponse();
  };
  const value = (depth: number): void => {
    check(depth <= 16 && ++values <= 8192); whitespace();
    if (text[offset] === '"') { string(); return; }
    if (text[offset] === "{") {
      offset++; whitespace(); const seen = new Set<string>(); if (text[offset] === "}") { offset++; return; }
      for (;;) {
        whitespace(); check(text[offset] === '"'); const key = string(); check(Buffer.byteLength(key) <= 128 && !seen.has(key)); seen.add(key);
        whitespace(); check(text[offset++] === ":"); value(depth + 1); whitespace(); if (text[offset] === "}") { offset++; return; } check(text[offset++] === ",");
      }
    }
    if (text[offset] === "[") {
      offset++; whitespace(); if (text[offset] === "]") { offset++; return; }
      for (;;) { value(depth + 1); whitespace(); if (text[offset] === "]") { offset++; return; } check(text[offset++] === ","); }
    }
    const token = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(offset)); check(token);
    if (/^[-\d]/.test(token[0])) check(Number.isFinite(Number(token[0])) && Math.abs(Number(token[0])) <= Number.MAX_SAFE_INTEGER);
    offset += token[0].length;
  };
  value(1); whitespace(); check(offset === text.length);
  try { return JSON.parse(text); } catch { return invalidOperatorResponse(); }
}

export function operatorReadEnvelope(value: unknown): unknown {
  const envelope = exact(value, ["contractVersion", "requestId", "generatedAt", "data"]);
  check(envelope.contractVersion === "service-lasso-operator.v2" && operatorId(envelope.requestId) && utc(envelope.generatedAt));
  return envelope.data;
}
function page<T>(value: unknown, limit: number, row: (value: unknown) => T): OperatorPage<T> {
  const result = exact(value, ["snapshotId", "sourceRevision", "rows", "nextCursor", "expiresAt", "truncated"]);
  check(operatorId(result.snapshotId) && operatorId(result.sourceRevision) && nullableId(result.nextCursor) && utc(result.expiresAt) && typeof result.truncated === "boolean");
  const rows = list(result.rows, limit).map(row);
  return { ...result, rows } as unknown as OperatorPage<T>;
}
export function readLogs(value: unknown, serviceId: string, limit: number): OperatorPage<OperatorLogRow> {
  return page(value, limit, input => {
    const row = exact(input, ["rowId", "serviceId", "stream", "runId", "time", "text", "truncated"]);
    check(operatorId(row.rowId) && row.serviceId === serviceId && one(row.stream, ["combined", "stdout", "stderr", "declared"]) && operatorId(row.runId) && utc(row.time) && operatorText(row.text, 4096) && typeof row.truncated === "boolean");
    return row as unknown as OperatorLogRow;
  });
}
export function readGraph(value: unknown, limit: number): OperatorPage<OperatorGraphGroup> {
  const result = page(value, limit, input => {
    const row = exact(input, ["node", "edges", "edgeOffset", "edgeTotal", "complete"]);
    const node = exact(row.node, ["serviceId", "role", "presence", "availability"]); const grant = availability(node.availability);
    check(operatorServiceId(node.serviceId) && one(node.role, ["service", "provider", "unknown"]) && one(node.presence, ["present", "missing"]));
    check(node.presence !== "missing" || node.role === "unknown" && grant.supported && !grant.available && grant.reasonCode === "dependency_blocked");
    check(integer(row.edgeOffset, 0, 4096) && integer(row.edgeTotal, 0, 4096) && typeof row.complete === "boolean");
    const edges = list(row.edges, 16); let previous = "";
    for (const entry of edges) {
      const edge = exact(entry, ["fromServiceId", "toServiceId", "kind", "state"]);
      check(operatorServiceId(edge.fromServiceId) && edge.toServiceId === node.serviceId && one(edge.kind, ["service", "provider"]) && one(edge.state, ["satisfied", "blocked", "unknown"]));
      const key = `${edge.fromServiceId}\0${edge.kind}`; check(!previous || Buffer.compare(Buffer.from(previous), Buffer.from(key)) < 0); previous = key;
    }
    check(row.edgeOffset + edges.length <= row.edgeTotal && row.complete === (row.edgeOffset + edges.length === row.edgeTotal) && (edges.length > 0 || row.edgeOffset === 0 && row.edgeTotal === 0));
    return row as unknown as OperatorGraphGroup;
  });
  check(!result.truncated); return result;
}
export function readInbox(value: unknown, limit: number, serviceId?: string): OperatorPage<OperatorInboxRow> {
  return page(value, limit, input => {
    const row = exact(input, ["rowId", "serviceId", "kind", "source", "severity", "status", "visibility", "createdAt", "summary", "capabilityIds"]);
    check(operatorId(row.rowId) && operatorServiceId(row.serviceId) && (!serviceId || row.serviceId === serviceId) && one(row.kind, ["system", "workflow", "service", "update", "security", "help", "error"]) && one(row.source, ["runtime", "service", "workflow", "updater", "broker", "admin-ui", "system"]) && one(row.severity, ["info", "success", "warning", "error", "critical"]) && one(row.status, ["unread", "read"]) && one(row.visibility, ["visible", "hidden"]) && utc(row.createdAt) && operatorText(row.summary, 512)); uniqueStrings(row.capabilityIds, 128, capabilities);
    return row as unknown as OperatorInboxRow;
  });
}
export function readQueue(value: unknown, limit: number, serviceId?: string): OperatorPage<OperatorQueueRow> {
  return page(value, limit, input => {
    const row = exact(input, ["rowId", "serviceId", "kind", "status", "severity", "createdAt", "summary", "planId"]);
    check(operatorId(row.rowId) && operatorServiceId(row.serviceId) && (!serviceId || row.serviceId === serviceId) && one(row.kind, ["update", "recovery", "diagnostic", "blocked_start", "failed_check", "config_drift", "manual"]) && one(row.status, ["open", "acknowledged", "deferred"]) && one(row.severity, ["info", "warning", "critical"]) && utc(row.createdAt) && operatorText(row.summary, 512) && nullableId(row.planId));
    return row as unknown as OperatorQueueRow;
  });
}
export function readAudit(value: unknown, limit: number, serviceId?: string): OperatorPage<OperatorAuditRow> {
  return page(value, limit, input => {
    const row = exact(input, ["rowId", "serviceId", "actor", "action", "status", "time", "summary", "integrity"]);
    check(operatorId(row.rowId) && operatorServiceId(row.serviceId) && (!serviceId || row.serviceId === serviceId) && operatorText(row.actor, 128) && operatorText(row.action, 128) && one(row.status, ["success", "failure", "denied", "skipped"]) && utc(row.time) && operatorText(row.summary, 512) && one(row.integrity, ["verified", "failed", "unverified"]));
    return row as unknown as OperatorAuditRow;
  });
}
export function readStack(value: unknown, serviceIds: readonly string[]): OperatorStackFrame {
  const result = exact(value, ["observedAt", "coreUptimeMs", "activeOperations", "rows", "incidents"]);
  check(utc(result.observedAt) && nullableInteger(result.coreUptimeMs));
  if (result.activeOperations !== null) { const active = exact(result.activeOperations, ["scope", "count"]); check(active.scope === "workspace" && integer(active.count)); }
  const rows = list(result.rows, 25); const seen = new Set<string>(); check(rows.length === serviceIds.length);
  for (const input of rows) { const row = exact(input, ["serviceId", "uptimeMs", "restartCount"], ["stackIntent"]); check(typeof row.serviceId === "string" && serviceIds.includes(row.serviceId) && !seen.has(row.serviceId) && nullableInteger(row.uptimeMs) && nullableInteger(row.restartCount) && (row.stackIntent === undefined || one(row.stackIntent, ["expected", "gated", "optional", "disabled", "unsupported", "prepared", "unprepared"]))); seen.add(row.serviceId); }
  let latest = result.observedAt;
  if (result.incidents !== null) for (const input of list(result.incidents, 12)) { const incident = exact(input, ["at", "serviceId", "kind"]); check(utc(incident.at) && incident.at <= latest && typeof incident.serviceId === "string" && serviceIds.includes(incident.serviceId) && one(incident.kind, ["http_check_failed", "health_failed", "service_stopped", "operation_failed", "operation_active"])); latest = incident.at; }
  return result as unknown as OperatorStackFrame;
}
export function readSamples(value: unknown, serviceIds: readonly string[]): OperatorSampleFrame {
  const result = exact(value, ["observedAt", "windowSeconds", "rows"]); check(utc(result.observedAt) && result.windowSeconds === 900);
  const rows = list(result.rows, 25); check(rows.length === serviceIds.length); const seen = new Set<string>();
  for (const input of rows) {
    const row = exact(input, ["serviceId", "state", "samples"]); check(typeof row.serviceId === "string" && serviceIds.includes(row.serviceId) && !seen.has(row.serviceId) && one(row.state, ["configured", "not_configured"])); seen.add(row.serviceId);
    const samples = list(row.samples, 60); check(row.state !== "not_configured" || samples.length === 0); let previous = Date.parse(result.observedAt) - 900000;
    for (const input of samples) { const sample = exact(input, ["at", "passed", "durationMs"]); check(utc(sample.at) && Date.parse(sample.at) >= previous && sample.at <= result.observedAt && typeof sample.passed === "boolean" && integer(sample.durationMs)); previous = Date.parse(sample.at); }
  }
  return result as unknown as OperatorSampleFrame;
}

function revisionGrant(row: Record<string, unknown>): void { const grant = availability(row.availability); check(grant.available ? operatorId(row.expectedRevision) : row.expectedRevision === null); }
function field(input: unknown): OperatorField {
  const row = exact(input, ["selector", "type", "value", "constraints", "readonly", "availability"]);
  check(operatorId(row.selector) && typeof row.readonly === "boolean"); const grant = availability(row.availability); check(grant.available || row.value === null);
  if (row.type === "boolean") { exact(row.constraints, []); check(row.value === null || typeof row.value === "boolean"); }
  else if (row.type === "integer") { const limits = exact(row.constraints, ["minimum", "maximum"]); check(integer(limits.minimum, -Number.MAX_SAFE_INTEGER) && integer(limits.maximum, -Number.MAX_SAFE_INTEGER) && limits.minimum <= limits.maximum && (row.value === null || integer(row.value, limits.minimum, limits.maximum))); }
  else if (row.type === "string") { const limits = exact(row.constraints, ["maxBytes"]); check(integer(limits.maxBytes, 1, 4096) && (row.value === null || operatorText(row.value, limits.maxBytes))); }
  else if (row.type === "enum") { const limits = exact(row.constraints, ["values"]); const choices = uniqueStrings(limits.values, 128); check(choices.length > 0 && (row.value === null || typeof row.value === "string" && choices.includes(row.value))); }
  else invalidOperatorResponse();
  return row as unknown as OperatorField;
}
export function readForm(value: unknown, kind: OperatorFormKind, serviceId: string): OperatorForm {
  const keys: Record<OperatorFormKind, string[]> = { config: ["modelEpoch", "fields", "catalogs"], setup: ["steps"], action: ["actions"], update: ["mode", "runningService", "candidateId", "checkStatus", "expectedRevision"], removal: ["generation", "categories", "expectedRevision"] };
  const row = exact(value, ["serviceId", "definitionRevision", "availability", ...keys[kind]]);
  check(row.serviceId === serviceId && operatorId(row.definitionRevision)); availability(row.availability);
  if (kind === "config") { check(operatorId(row.modelEpoch)); const fields = list(row.fields, 128).map(field); check(new Set(fields.map(item => item.selector)).size === fields.length); check(list(row.catalogs, 0).length === 0); }
  if (kind === "setup") {
    const seen = new Set<string>();
    for (const input of list(row.steps, 128)) { const step = exact(input, ["stepId", "description", "rerun", "definitionRevision", "inputFields", "status", "availability", "expectedRevision"]); check(operatorId(step.stepId) && !seen.has(step.stepId) && operatorText(step.description, 1024) && one(step.rerun, ["manual", "ifMissing", "always", "ifChanged"]) && operatorId(step.definitionRevision) && (step.status === null || one(step.status, ["succeeded", "failed", "timeout", "skipped"]))); seen.add(step.stepId); check(list(step.inputFields, 0).length === 0); revisionGrant(step); }
  }
  if (kind === "action") {
    const seen = new Set<string>();
    for (const input of list(row.actions, 128)) {
      const action = exact(input, ["actionId", "description", "definitionRevision", "payloadPolicy", "inputFields", "payloadReferences", "requiredProfile", "requiredScopes", "declaredPermission", "availability", "expectedRevision"]);
      check(operatorId(action.actionId) && !seen.has(action.actionId) && operatorText(action.description, 1024) && operatorId(action.definitionRevision) && one(action.requiredProfile, ["observer", "operator", "maintainer", "administrator"]) && operatorText(action.declaredPermission, 128)); seen.add(action.actionId); uniqueStrings(action.requiredScopes, 7, scopes); revisionGrant(action);
      const policy = exact(action.payloadPolicy, ["inline", "references", "allowMixed", "required"]); check(Object.values(policy).every(value => typeof value === "boolean") && (!policy.allowMixed || policy.inline && policy.references) && (!policy.required || policy.inline || policy.references)); check(action.inputFields === null);
      for (const input of list(action.payloadReferences, 128)) { const reference = exact(input, ["payloadRef", "label", "availability"]); check(nullableId(reference.payloadRef) && operatorText(reference.label, 256)); availability(reference.availability); }
    }
  }
  if (kind === "update") { check(one(row.mode, ["disabled", "notify", "download", "install"]) && one(row.runningService, ["skip", "require-stopped", "stop-start", "restart"]) && nullableId(row.candidateId) && one(row.checkStatus, ["not_checked", "latest", "update_available", "pinned", "unavailable", "check_failed"])); revisionGrant(row); }
  if (kind === "removal") { check(operatorId(row.generation)); const seen = new Set<string>(); check(list(row.categories, 6).length === 6); for (const input of list(row.categories, 6)) { const category = exact(input, ["code", "disposition"]); check(one(category.code, ["runtime_artifacts", "config", "userdata", "backups", "logs", "private_recovery"]) && !seen.has(category.code as string) && one(category.disposition, ["unknown", "retain", "eligible_remove"]) && (category.code === "runtime_artifacts" || category.disposition !== "eligible_remove")); seen.add(category.code as string); } revisionGrant(row); }
  return row as unknown as OperatorForm;
}

export interface OperatorPageSelection { limit?: number; cursor?: string; serviceId?: string; filter?: string }
export function operatorSelection(options: OperatorPageSelection, maximum: number, filterValues?: readonly string[], defaultFilter?: string, filterKey = "filter"): URLSearchParams {
  const limit = options.limit ?? maximum;
  if (!integer(limit, 1, maximum) || options.cursor !== undefined && !operatorId(options.cursor) || options.serviceId !== undefined && !operatorServiceId(options.serviceId)) operatorInput();
  const filter = options.filter ?? defaultFilter; if (filter !== undefined && (!filterValues || !filterValues.includes(filter))) operatorInput();
  const query = new URLSearchParams({ limit: String(limit) });
  if (options.cursor !== undefined) query.set("cursor", options.cursor);
  if (options.serviceId !== undefined) query.set("serviceId", options.serviceId);
  if (filter !== undefined) query.set(filterKey, filter);
  return query;
}
export function operatorServiceSelection(serviceIds: readonly string[], required = false): URLSearchParams {
  if (serviceIds.length > 25 || required && serviceIds.length === 0 || serviceIds.some(id => !operatorServiceId(id)) || new Set(serviceIds).size !== serviceIds.length) operatorInput();
  const query = new URLSearchParams(); for (const serviceId of serviceIds) query.append("serviceId", serviceId); return query;
}
