import { readBoundedOperatorBody, parseOperatorJson, operatorReadEnvelope, operatorServiceId, operatorId, operatorText, operatorInput, operatorSelection, operatorServiceSelection, readLogs, readForm, readGraph, readStack, readSamples, readInbox, readQueue, readAudit } from "./operator-read-contract.js";
import type { OperatorPageSelection, OperatorFormKind } from "./operator-read-contract.js";
import { CliError } from "./errors.js";
import { assertCoreTokenTransport } from "./config.js";
import { admitProfileUrl, type ProfileAuthMode } from "./connection-profile.js";

export type FetchLike = typeof fetch;

const approvalHint = "Approve the service with `service-lassoctl trust approve <service-id> --confirm`, or re-run with --auto-approve.";
const trustFailures: Record<string, { message: string; hint?: string }> = {
  awaiting_approval: { message: "Core requires approval before this action can run.", hint: approvalHint },
  certificate_expired: { message: "Core rejected the action because the service certificate has expired.", hint: "Renew or reissue the certificate before retrying." },
  publisher_revoked: { message: "Core rejected the action because the publisher has been revoked.", hint: "Restore a trusted publisher before retrying." },
  service_not_approved: { message: "Core rejected the action because the service is not approved.", hint: approvalHint },
};

function coreFailureCode(raw: string): string | undefined {
  if (!raw || raw.length > 65536) return undefined;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    const nested = record.error && typeof record.error === "object" && !Array.isArray(record.error)
      ? (record.error as Record<string, unknown>).code : undefined;
    const candidate = typeof record.code === "string" ? record.code
      : typeof record.error === "string" ? record.error : nested;
    return typeof candidate === "string" && /^[a-z][a-z0-9_]{0,63}$/.test(candidate) ? candidate : undefined;
  } catch {
    return undefined;
  }
}

function trustFailure(code: string): CliError | undefined {
  const failure = trustFailures[code];
  return failure ? new CliError(code, failure.message, failure.hint) : undefined;
}

export interface CoreClientOptions {
  baseUrl: string;
  token?: string;
  authMode?: ProfileAuthMode;
  scopes?: string[];
  localAdminToken?: string;
  fetch?: FetchLike;
}

export class CoreClient {
  private readonly requestFetch: FetchLike;
  public constructor(private readonly options: CoreClientOptions) {
    if (options.authMode) {
      admitProfileUrl(options.baseUrl, options.authMode, options.scopes ?? []);
      if (options.localAdminToken) throw new CliError("conflicting_profile_credentials", "Shared profile authentication cannot be combined with a separate local-admin credential.");
    }
    if (!options.authMode) {
      assertCoreTokenTransport(options.baseUrl, options.token);
      assertCoreTokenTransport(options.baseUrl, options.localAdminToken);
    }
    this.requestFetch = options.fetch ?? fetch;
  }

  public async health(): Promise<unknown> {
    return this.request("/api/health");
  }

  public async inspect(): Promise<unknown> {
    const [health, instance, capabilities] = await Promise.all([
      this.health(),
      this.request("/api/runtime/instance"),
      this.request("/api/runtime/capabilities"),
    ]);
    return { health, instance, capabilities };
  }

  public async operatorStatus(): Promise<OperatorStatus> { return operatorStatusRecord(await this.request("/api/runtime/instance")); }

  private async operatorV2(path: string, init?: RequestInit): Promise<unknown> {
    const value = await this.request(`/api/operator/v2${path}`, init);
    if (!value || typeof value !== "object" || Array.isArray(value) ||
        (value as { contractVersion?: unknown }).contractVersion !== "service-lasso-operator.v2" ||
        typeof (value as { requestId?: unknown }).requestId !== "string" ||
        typeof (value as { generatedAt?: unknown }).generatedAt !== "string" ||
        !("data" in value)) {
      throw new CliError("invalid_core_response", "Core returned an invalid operator/v2 response.");
    }
    return (value as { data: unknown }).data;
  }

  public operatorV2Discovery(): Promise<unknown> {
    return this.operatorV2("/discovery");
  }

  public operatorV2Services(): Promise<unknown> {
    return this.operatorV2("/services");
  }

  public operatorV2Detail(serviceId: string): Promise<unknown> {
    return this.operatorV2(`/services/${this.serviceId(serviceId)}`);
  }

  private async operatorRead<T>(path: string, validate: (data: unknown) => T): Promise<T> {
    const response = await this.request(`/api/operator/v2${path}`, undefined, false, false, true);
    return validate(operatorReadEnvelope(response));
  }

  private operatorReadService(serviceId: string): string {
    if (!operatorServiceId(serviceId)) operatorInput();
    return encodeURIComponent(serviceId);
  }

  public operatorV2Logs(serviceId: string, options: { stream?: string; search?: string; limit?: number; cursor?: string } = {}) {
    const id = this.operatorReadService(serviceId);
    const stream = options.stream ?? "combined";
    if (!["combined", "stdout", "stderr", "declared"].includes(stream) || options.search !== undefined && !operatorText(options.search, 256)) operatorInput();
    const query = operatorSelection({ limit: options.limit ?? 25, cursor: options.cursor }, 50);
    query.set("stream", stream); if (options.search) query.set("search", options.search);
    return this.operatorRead(`/services/${id}/logs?${query}`, data => readLogs(data, serviceId, options.limit ?? 25));
  }

  public operatorV2Form(serviceId: string, kind: OperatorFormKind) {
    const id = this.operatorReadService(serviceId);
    if (!["config", "setup", "action", "update", "removal"].includes(kind)) operatorInput();
    return this.operatorRead(`/services/${id}/${kind}-form`, data => readForm(data, kind, serviceId));
  }

  public operatorV2Graph(options: Pick<OperatorPageSelection, "limit" | "cursor"> = {}) {
    const query = operatorSelection(options, 10);
    return this.operatorRead(`/graph?${query}`, data => readGraph(data, options.limit ?? 10));
  }

  public operatorV2StackRuntime(serviceIds: readonly string[] = []) {
    const query = operatorServiceSelection(serviceIds);
    return this.operatorRead(`/stack-runtime${query.size ? "?" + query : ""}`, data => readStack(data, serviceIds));
  }

  public operatorV2HealthSamples(serviceIds: readonly string[]) {
    const query = operatorServiceSelection(serviceIds, true);
    return this.operatorRead(`/health-check-samples?${query}`, data => readSamples(data, serviceIds));
  }

  public operatorV2Inbox(options: OperatorPageSelection = {}) {
    const query = operatorSelection(options, 25, ["all", "unread", "updates", "system", "workflow", "service", "errors", "hidden"], "all");
    return this.operatorRead(`/inbox?${query}`, data => readInbox(data, options.limit ?? 25, options.serviceId));
  }

  public operatorV2Queue(options: OperatorPageSelection = {}) {
    const query = operatorSelection(options, 25, ["all", "open", "acknowledged", "deferred"], "open", "status");
    return this.operatorRead(`/queue?${query}`, data => readQueue(data, options.limit ?? 25, options.serviceId));
  }

  public operatorV2Audit(options: OperatorPageSelection & { action?: string } = {}) {
    const query = operatorSelection(options, 25, ["all", "success", "failure", "denied", "skipped"], "all", "status");
    if (options.action !== undefined) { if (!operatorId(options.action)) operatorInput(); query.set("action", options.action); }
    return this.operatorRead(`/audit?${query}`, data => readAudit(data, options.limit ?? 25, options.serviceId));
  }

  public operatorV2LifecycleAvailability(serviceId: string): Promise<unknown> {
    return this.operatorV2(`/services/${this.serviceId(serviceId)}/lifecycle-availability`);
  }

  public operatorV2Preview(serviceId: string, body: unknown): Promise<unknown> {
    return this.operatorV2(`/services/${this.serviceId(serviceId)}/preview`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  public operatorV2Execute(serviceId: string, body: unknown): Promise<unknown> {
    return this.operatorV2(`/services/${this.serviceId(serviceId)}/execute`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  public operatorV2Operation(operationId: string, signal?: AbortSignal): Promise<unknown> {
    if (!/^[-A-Za-z0-9_]{8,200}$/.test(operationId)) throw new CliError("invalid_operation_id", "Operation id must be an opaque operation identifier.");
    return this.operatorV2(`/operations/${encodeURIComponent(operationId)}`, { signal });
  }

  public operatorV2Cancel(operationId: string): Promise<unknown> {
    if (!/^[-A-Za-z0-9_]{8,200}$/.test(operationId)) throw new CliError("invalid_operation_id", "Operation id must be an opaque operation identifier.");
    return this.operatorV2(`/operations/${encodeURIComponent(operationId)}/cancel`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
  }

  private serviceId(serviceId: string): string {
    if (!serviceId || serviceId.includes("/")) throw new CliError("invalid_service_id", "Service id is required and cannot contain a slash.");
    return encodeURIComponent(serviceId);
  }

  public async registerReleasedService(input: ReleasedServiceRegistration): Promise<ReleasedServiceOperation> {
    if (!input.confirm) throw new CliError("confirmation_required", "This action changes a running Core instance. Re-run with --confirm after reviewing the target.");
    assertReleasedServiceRegistration(input);
    return this.requestOperation("/api/runtime/actions/importService", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    }, true);
  }

  public trustCertificates(): Promise<unknown> {
    return this.request("/api/v1/trust/certificates");
  }

  public trustServices(): Promise<unknown> {
    return this.request("/api/v1/trust/services");
  }

  public trustApprove(serviceId: string, autoApprove = false): Promise<unknown> {
    return this.request(`/api/v1/trust/services/${this.serviceId(serviceId)}/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approvalMethod: autoApprove ? "auto_approved" : "operator" }),
    });
  }

  public trustRevoke(publisherId: string): Promise<unknown> {
    if (!publisherId || publisherId.length > 128 || /[\\/\x00-\x1f]/.test(publisherId) || publisherId === "." || publisherId === "..") {
      throw new CliError("invalid_publisher_id", "Publisher id is required and cannot contain a slash.");
    }
    return this.request(`/api/v1/trust/publishers/${encodeURIComponent(publisherId)}/revoke`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
  }

  public trustInsecure(serviceId: string, input: { execution?: boolean; updates?: boolean; reason: string }): Promise<unknown> {
    const reason = input.reason.trim();
    if (!reason || reason.length > 512 || /[\x00-\x1f]/.test(reason)) {
      throw new CliError("invalid_options", "Reason is required and must be bounded text.");
    }
    const body: Record<string, unknown> = { reason };
    if (input.execution !== undefined) body.allowInsecureExecution = input.execution;
    if (input.updates !== undefined) body.allowInsecureUpdates = input.updates;
    return this.request(`/api/v1/trust/services/${this.serviceId(serviceId)}/insecure`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  public async releasedServiceOperation(operationId: string): Promise<ReleasedServiceOperation> {
    if (!/^sro_[a-f0-9]{32}$/.test(operationId)) {
      throw new CliError("invalid_operation_id", "Operation id must be a service-registration operation id.");
    }
    return this.requestOperation(`/api/operator/operations/${encodeURIComponent(operationId)}`);
  }

  private async requestOperation(path: string, init?: RequestInit, acceptConflict = false): Promise<ReleasedServiceOperation> {
    const response = await this.request(path, init, acceptConflict, true);
    if (!response || typeof response !== "object" || Array.isArray(response) || !("operation" in response) || !isReleasedServiceOperation(response.operation)) {
      throw new CliError("invalid_core_response", "Core returned an invalid service-registration operation response.");
    }
    return response.operation;
  }

  private async request(path: string, init?: RequestInit, acceptConflict = false, useLocalAdminToken = false, boundedOperatorRead = false): Promise<unknown> {
    let response: Response;
    let raw: string;
    let invalidBoundedBody = false;
    try {
      const target = this.options.authMode
        ? new URL(this.options.baseUrl.replace(/\/+$/, "") + path)
        : new URL(path, this.options.baseUrl);
      response = await this.requestFetch(target, {
        ...init,
        // A redirect can change the origin after the token transport check.
        // Reject it rather than allowing fetch to replay a request elsewhere.
        redirect: "error",
        headers: {
          accept: "application/json",
          ...(this.options.token ? this.options.authMode === "local-admin"
            ? { "x-service-lasso-admin-token": this.options.token }
            : { authorization: `Bearer ${this.options.token}` } : {}),
          ...(useLocalAdminToken && this.options.localAdminToken ? { "x-service-lasso-admin-token": this.options.localAdminToken } : {}),
          ...init?.headers,
        },
      });
      if (boundedOperatorRead && !response.ok) {
        void response.body?.cancel().catch(() => undefined);
        raw = "";
      } else if (boundedOperatorRead) {
        try { raw = await readBoundedOperatorBody(response); }
        catch (error) { invalidBoundedBody = error instanceof CliError && error.code === "invalid_core_response"; throw error; }
      } else raw = await response.text();
    } catch (error) {
      if (invalidBoundedBody) throw new CliError("invalid_core_response", "Core returned an invalid operator/v2 response.");
      // Fetch implementations can include request headers in their errors. Do
      // not expose their detail because it may contain the configured token.
      throw new CliError("core_unreachable", "Could not reach Service Lasso Core.", "Set SERVICE_LASSO_CORE_URL or run `service-lassoctl config set core-url <url>`.");
    }
    if (!response.ok) {
      const failure = coreFailureCode(raw);
      const classified = failure ? trustFailure(failure) : undefined;
      if (classified) throw classified;
    }
    if (!response.ok && !(acceptConflict && response.status === 409)) {
      // Core response bodies can include operator-specific or sensitive detail.
      // Keep the CLI's public error contract to status metadata only.
      throw new CliError("core_api_error", `Core returned HTTP ${response.status}.`);
    }
    try {
      return raw ? boundedOperatorRead ? parseOperatorJson(raw) : JSON.parse(raw) : {};
    } catch {
      throw new CliError("invalid_core_response", "Core returned a non-JSON response.");
    }
  }
}

export type LifecycleAction = "install" | "config" | "start" | "stop" | "restart";
export interface LifecycleExecute { action: LifecycleAction; serviceId: string; idempotencyKey: string; confirmationId: string; confirmationPhrase: string; }
type AvailabilityAction = LifecycleAction | "reload" | "update_check" | "update_download";
export interface LifecycleAvailability { contractVersion: string; actions: Array<{ action: AvailabilityAction; available: boolean; cancellationSupported?: boolean }>; }
function isAvailability(value: unknown): value is LifecycleAvailability {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const response = value as { contractVersion?: unknown; actions?: unknown };
  if (typeof response.contractVersion !== "string" || !Array.isArray(response.actions) || response.actions.length === 0) return false;
  const seen = new Set<AvailabilityAction>();
  return response.actions.every((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return false;
    const action = candidate as { action?: unknown; available?: unknown; cancellationSupported?: unknown };
    if (!isAvailabilityAction(action.action) || typeof action.available !== "boolean" || (action.cancellationSupported !== undefined && typeof action.cancellationSupported !== "boolean") || seen.has(action.action)) return false;
    seen.add(action.action);
    return true;
  });
}

function isLifecycleAction(value: unknown): value is LifecycleAction {
  return value === "install" || value === "config" || value === "start" || value === "stop" || value === "restart";
}

function isAvailabilityAction(value: unknown): value is AvailabilityAction {
  return isLifecycleAction(value) || value === "reload" || value === "update_check" || value === "update_download";
}

export interface LifecyclePreview {
  contractVersion: "service-lasso-mcp-guarded-action.v1";
  action: string;
  confirmation: { id: string; expiresAt: string; phrase: string };
  preflight: { targets: string[]; effects: string[]; executable: boolean; skippedReason: string | null; requiredProfile: string };
  safety: { mutating: false; redacted: true };
}

export interface LifecycleOperationPayload {
  operation: {
    operationId: string;
    action?: string;
    status?: string;
    phase?: string;
    progress?: number;
    summary?: string;
    targetIds?: string[];
    cancellationSupported: boolean;
    outcome?: string | null;
  };
  cancellation?: { result: "requested" | "unsupported" | "too_late"; terminal: boolean };
}

function record(value: unknown, error = "Core returned an invalid durable lifecycle response."): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CliError("invalid_core_response", error);
  return value as Record<string, unknown>;
}

function strings(value: unknown, error: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) throw new CliError("invalid_core_response", error);
  return value as string[];
}

function safeText(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 160
    && /^[\x20-\x7e]+$/.test(value) && !/[\\/]|:\/\//.test(value);
}

function opaqueId(value: unknown): value is string {
  return safeText(value) && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
}

function isoTime(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value);
}

export interface OperatorStatus {
  instance: null | { instanceId: string; generationId: string; phase: "starting" | "running" | "stopping" | "stopped" | "failed" | "superseded"; status: "active" | "stale" | "unknown"; version: string; startedAt: string; updatedAt: string; };
  registry: { activeCount: number; staleCount: number; unknownCount: number };
}

function operatorStatusRecord(value: unknown): OperatorStatus {
  const response = record(value, "Core returned an invalid operator status response.");
  const registry = record(response.registry, "Core returned an invalid operator status response.");
  if (![registry.activeCount, registry.staleCount, registry.unknownCount].every((count) => typeof count === "number" && Number.isSafeInteger(count) && count >= 0)) throw new CliError("invalid_core_response", "Core returned an invalid operator status response.");
  if (response.instance === null) return { instance: null, registry: { activeCount: registry.activeCount as number, staleCount: registry.staleCount as number, unknownCount: registry.unknownCount as number } };
  const instance = record(response.instance, "Core returned an invalid operator status response.");
  if (!opaqueId(instance.instanceId) || !opaqueId(instance.generationId) || !safeText(instance.version) || !isoTime(instance.startedAt) || !isoTime(instance.updatedAt)
    || !["starting", "running", "stopping", "stopped", "failed", "superseded"].includes(instance.phase as string)
    || !["active", "stale", "unknown"].includes(instance.status as string)) throw new CliError("invalid_core_response", "Core returned an invalid operator status response.");
  return { instance: { instanceId: instance.instanceId, generationId: instance.generationId, phase: instance.phase as OperatorStatus["instance"] extends infer T ? T extends { phase: infer P } ? P : never : never, status: instance.status as "active" | "stale" | "unknown", version: instance.version, startedAt: instance.startedAt, updatedAt: instance.updatedAt }, registry: { activeCount: registry.activeCount as number, staleCount: registry.staleCount as number, unknownCount: registry.unknownCount as number } };
}

function previewRecord(value: unknown): LifecyclePreview {
  const response = record(value);
  const confirmation = record(response.confirmation);
  const preflight = record(response.preflight);
  if (response.contractVersion !== "service-lasso-mcp-guarded-action.v1" || typeof response.action !== "string" ||
    confirmation.status !== "pending" || typeof confirmation.id !== "string" || typeof confirmation.expiresAt !== "string" || typeof confirmation.confirmationPhrase !== "string" ||
    typeof preflight.executable !== "boolean" || (preflight.skippedReason !== null && typeof preflight.skippedReason !== "string") || typeof preflight.requiredProfile !== "string") {
    throw new CliError("invalid_core_response", "Core returned an invalid durable lifecycle preview.");
  }
  return {
    contractVersion: "service-lasso-mcp-guarded-action.v1",
    action: response.action,
    confirmation: { id: confirmation.id, expiresAt: confirmation.expiresAt, phrase: confirmation.confirmationPhrase },
    preflight: { targets: strings(preflight.targets, "Core returned an invalid durable lifecycle preview."), effects: strings(preflight.effects, "Core returned an invalid durable lifecycle preview."), executable: preflight.executable, skippedReason: preflight.skippedReason, requiredProfile: preflight.requiredProfile },
    safety: { mutating: false, redacted: true },
  };
}

function operationPayload(value: unknown): LifecycleOperationPayload {
  const response = record(value);
  const operation = record(response.operation);
  if (typeof operation.operationId !== "string" || typeof operation.cancellationSupported !== "boolean") {
    throw new CliError("invalid_core_response", "Core returned an invalid durable lifecycle operation.");
  }
  const allowed = ["action", "status", "phase", "summary"] as const;
  for (const key of allowed) if (operation[key] !== undefined && typeof operation[key] !== "string") throw new CliError("invalid_core_response", "Core returned an invalid durable lifecycle operation.");
  if (operation.progress !== undefined && (typeof operation.progress !== "number" || !Number.isFinite(operation.progress))) throw new CliError("invalid_core_response", "Core returned an invalid durable lifecycle operation.");
  if (operation.outcome !== undefined && operation.outcome !== null && typeof operation.outcome !== "string") throw new CliError("invalid_core_response", "Core returned an invalid durable lifecycle operation.");
  const cancellation = response.cancellation === undefined ? undefined : record(response.cancellation);
  if (cancellation && (typeof cancellation.result !== "string" || typeof cancellation.terminal !== "boolean" || !["requested", "unsupported", "too_late"].includes(cancellation.result))) throw new CliError("invalid_core_response", "Core returned an invalid durable lifecycle cancellation.");
  return {
    operation: {
      operationId: operation.operationId,
      ...(typeof operation.action === "string" ? { action: operation.action } : {}),
      ...(typeof operation.status === "string" ? { status: operation.status } : {}),
      ...(typeof operation.phase === "string" ? { phase: operation.phase } : {}),
      ...(typeof operation.progress === "number" ? { progress: operation.progress } : {}),
      ...(typeof operation.summary === "string" ? { summary: operation.summary } : {}),
      ...(operation.targetIds === undefined ? {} : { targetIds: strings(operation.targetIds, "Core returned an invalid durable lifecycle operation.") }),
      cancellationSupported: operation.cancellationSupported,
      ...(operation.outcome === undefined || operation.outcome === null ? { outcome: null } : { outcome: operation.outcome }),
    },
    ...(cancellation ? { cancellation: { result: cancellation.result as "requested" | "unsupported" | "too_late", terminal: cancellation.terminal as boolean } } : {}),
  };
}

export interface ReleasedServiceRegistration {
  repo: string;
  tag: string;
  expectedCommit: string;
  expectedManifestSha256: string;
  idempotencyKey: string;
  confirm: true;
  autoApprove?: true;
}

export interface ReleasedServiceOperation {
  id: string;
  kind: "service_registration";
  status: "completed" | "conflict" | "unknown";
  replayed: boolean;
  actorId: string;
  repo: string;
  tag: string;
  sourceCommit: string;
  serviceId: string;
  version: string | null;
  createdAt: string;
  completedAt: string | null;
  errorCode: string | null;
}

function assertReleasedServiceRegistration(input: ReleasedServiceRegistration): void {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input.repo)) throw new CliError("invalid_release_reference", "Repository must be an owner/repository release reference.");
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(input.tag)) throw new CliError("invalid_release_reference", "Tag must be a bounded release tag.");
  if (!/^[a-f0-9]{40}$/.test(input.expectedCommit)) throw new CliError("invalid_release_reference", "Expected commit must be a lowercase 40-character commit SHA.");
  if (!/^[a-f0-9]{64}$/.test(input.expectedManifestSha256)) throw new CliError("invalid_release_reference", "Expected manifest SHA-256 must be a lowercase digest.");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{7,127}$/.test(input.idempotencyKey)) throw new CliError("invalid_idempotency_key", "Idempotency key must be an opaque 8-128 character key.");
}

function isReleasedServiceOperation(value: unknown): value is ReleasedServiceOperation {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const operation = value as Partial<ReleasedServiceOperation>;
  return typeof operation.id === "string" && operation.kind === "service_registration"
    && (operation.status === "completed" || operation.status === "conflict" || operation.status === "unknown")
    && typeof operation.replayed === "boolean" && typeof operation.actorId === "string"
    && typeof operation.repo === "string" && typeof operation.tag === "string"
    && typeof operation.sourceCommit === "string" && typeof operation.serviceId === "string"
    && (typeof operation.version === "string" || operation.version === null)
    && typeof operation.createdAt === "string" && (typeof operation.completedAt === "string" || operation.completedAt === null)
    && (typeof operation.errorCode === "string" || operation.errorCode === null);
}
