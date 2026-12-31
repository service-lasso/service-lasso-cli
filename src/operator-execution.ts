import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { CoreClient } from "./core-client.js";
import type { OperatorRemovalForm } from "./operator-read-contract.js";
import { CliError } from "./errors.js";

export const SERVICE_REMOVAL_ACTION = "service_remove_retain_data";
const REMOVAL_CONFIRMATION_PREFIX = "confirm service-remove-retain-data ";

const activeStates = new Set(["queued", "running", "cancelling"]);
const terminalStates = new Set(["succeeded", "failed", "cancelled", "skipped", "unknown_after_crash"]);
const opaque = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const serviceId = (value: unknown): value is string => typeof value === "string" && /^@?[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const timestamp = (value: unknown): value is string => typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value));

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalidResponse();
  return value as Record<string, unknown>;
}

function invalidResponse(): never {
  throw new CliError("invalid_core_response", "Core returned an invalid operator execution response.");
}

function parseOperation(value: unknown) {
  const { operationId, actionId, serviceId: target, targets, status, phase, outcome, correlationId,
    createdAt, updatedAt, expiresAt, cancellationSupported } = object(object(value).operation);
  if (!opaque(operationId) || !opaque(actionId) || !serviceId(target) || !opaque(correlationId) ||
      !Array.isArray(targets) || targets.length < 1 || targets.length > 256 || targets[0] !== target ||
      !targets.every(serviceId) || new Set(targets).size !== targets.length ||
      typeof status !== "string" || !opaque(phase) || typeof cancellationSupported !== "boolean" ||
      !timestamp(createdAt) || !timestamp(updatedAt) || !timestamp(expiresAt) ||
      Date.parse(updatedAt) < Date.parse(createdAt) || Date.parse(expiresAt) < Date.parse(createdAt) ||
      !(activeStates.has(status) && outcome === null || terminalStates.has(status) && outcome === status)) {
    invalidResponse();
  }
  return {
    operationId, actionId, serviceId: target, targets: targets as string[], status, phase,
    outcome: outcome as string | null, correlationId, createdAt, updatedAt, expiresAt, cancellationSupported,
  };
}

export function operatorWaitSeconds(wait: boolean | undefined, timeout: string | undefined): number | undefined {
  if (!wait && timeout !== undefined) {
    throw new CliError("invalid_timeout", "--timeout requires --wait.");
  }
  if (!wait) return undefined;
  if (timeout === undefined) return 60;
  if (!/^\d{1,3}$/.test(timeout) || Number(timeout) < 1 || Number(timeout) > 600) {
    throw new CliError("invalid_timeout", "--timeout must be an integer between 1 and 600 seconds.");
  }
  return Number(timeout);
}

export async function waitForOperatorExecution(
  submission: unknown,
  read: (operationId: string, signal: AbortSignal) => Promise<unknown>,
  seconds: number,
) {
  const initial = parseOperation(submission);
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), seconds * 1000);
  try {
    let last = initial;
    for (;;) {
      const current = parseOperation(await read(initial.operationId, controller.signal));
      if (current.operationId !== initial.operationId || current.serviceId !== initial.serviceId ||
          current.actionId !== initial.actionId || current.correlationId !== initial.correlationId ||
          Date.parse(current.updatedAt) < Date.parse(last.updatedAt) ||
          last.outcome !== null && current.outcome !== last.outcome) invalidResponse();
      if (current.outcome !== null) return { operation: current };
      last = current;
      await delay(200, undefined, { signal: controller.signal });
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error;
    throw new CliError("operation_timeout", "Timed out waiting for the accepted Core operation.",
      `Read the original operation with \`service-lassoctl operator operation ${initial.operationId}\`.`);
  } finally {
    clearTimeout(deadline);
  }
}

function actionEntry(entries: unknown, key: string, action: string): Record<string, unknown> | undefined {
  if (!Array.isArray(entries)) return undefined;
  const matches = entries.map(object).filter(entry => entry[key] === action);
  return matches.length === 1 ? matches[0] : undefined;
}

function granted(value: unknown): boolean {
  const availability = object(value);
  return availability.supported === true && availability.available === true;
}

export async function runConfirmedOperatorAction(
  core: CoreClient, target: string, action: string,
  renderConfirmation: (service: string, action: string) => void,
  autoApprove = false,
): Promise<unknown> {
  if (!serviceId(target) || !opaque(action)) {
    throw new CliError("invalid_operator_action", "Enter a valid service identifier and operator action.");
  }
  if (autoApprove) await core.trustApprove(target, true);
  const availability = object(await core.operatorV2LifecycleAvailability(target));
  const revision = availability.definitionRevision;
  const capability = actionEntry(availability.capabilities, "id", action);
  const binding = actionEntry(availability.mutationBindings, "actionId", action);
  if (availability.serviceId !== target || !opaque(revision) || !capability || !binding ||
      !granted(capability.availability) || !granted(binding.availability) || binding.expectedRevision !== revision) {
    throw new CliError("action_unavailable", "Core did not advertise a bound, available action for this service.");
  }
  const preview = object(await core.operatorV2Preview(target, {
    actionId: action, definitionRevision: revision, expectedRevision: revision, input: {},
  }));
  if (preview.serviceId !== target || preview.actionId !== action ||
      preview.definitionRevision !== revision || preview.expectedRevision !== revision || !opaque(preview.planId)) {
    invalidResponse();
  }
  const confirmation = object(preview.confirmation);
  if (confirmation.required !== true) {
    throw new CliError("action_unavailable", "Core did not issue a confirmation for this action.");
  }
  const prefix = `confirm ${action.replaceAll("_", "-")} `;
  if (!opaque(confirmation.id) || typeof confirmation.phraseKey !== "string" ||
      !confirmation.phraseKey.startsWith(prefix) || !/^[a-f0-9]{32}$/.test(confirmation.phraseKey.slice(prefix.length)) ||
      !timestamp(confirmation.expiresAt)) {
    invalidResponse();
  }
  renderConfirmation(target, action);
  return core.operatorV2Execute(target, {
    planId: preview.planId, idempotencyKey: randomUUID(), expectedRevision: preview.expectedRevision,
    confirmationId: confirmation.id, confirmationResponse: confirmation.phraseKey,
  });
}

export interface ServiceRemovalPreview {
  planId: string;
  actionId: typeof SERVICE_REMOVAL_ACTION;
  expectedRevision: string;
  generation?: string;
  effects: string[];
  confirmation: { required: true; expiresAt: string };
  expiresAt: string;
}

export async function runServiceRemoval(
  core: CoreClient, form: OperatorRemovalForm,
  renderPreview: (preview: ServiceRemovalPreview) => void,
): Promise<{ accepted: unknown; preview: ServiceRemovalPreview }> {
  if (!serviceId(form.serviceId) || !opaque(form.definitionRevision) ||
      !form.availability.available || !opaque(form.expectedRevision)) {
    throw new CliError("service_removal_unavailable", "Core did not grant a removal revision for this service.");
  }
  const preview = object(await core.operatorV2Preview(form.serviceId, {
    actionId: SERVICE_REMOVAL_ACTION,
    definitionRevision: form.definitionRevision,
    expectedRevision: form.expectedRevision,
    input: { retainData: true },
  }));
  const confirmation = object(preview.confirmation);
  if (preview.serviceId !== form.serviceId || preview.actionId !== SERVICE_REMOVAL_ACTION ||
      preview.definitionRevision !== form.definitionRevision || preview.expectedRevision !== form.expectedRevision ||
      !opaque(preview.planId) || !(preview.generation === undefined || opaque(preview.generation)) ||
      !Array.isArray(preview.effects) || !preview.effects.every((effect) => typeof effect === "string" && effect.length > 0) ||
      confirmation.required !== true || !opaque(confirmation.id) ||
      typeof confirmation.phraseKey !== "string" || !confirmation.phraseKey.startsWith(REMOVAL_CONFIRMATION_PREFIX) ||
      !/^[a-f0-9]{32}$/.test(confirmation.phraseKey.slice(REMOVAL_CONFIRMATION_PREFIX.length)) ||
      !timestamp(confirmation.expiresAt) || !timestamp(preview.expiresAt)) {
    invalidResponse();
  }
  const safePreview: ServiceRemovalPreview = {
    planId: preview.planId,
    actionId: SERVICE_REMOVAL_ACTION,
    expectedRevision: form.expectedRevision,
    ...(typeof preview.generation === "string" ? { generation: preview.generation } : {}),
    effects: preview.effects as string[],
    confirmation: { required: true, expiresAt: confirmation.expiresAt },
    expiresAt: preview.expiresAt,
  };
  renderPreview(safePreview);
  const accepted = await core.operatorV2Execute(form.serviceId, {
    actionId: SERVICE_REMOVAL_ACTION,
    planId: preview.planId,
    expectedRevision: form.expectedRevision,
    confirmationId: confirmation.id,
    confirmationResponse: confirmation.phraseKey,
    idempotencyKey: randomUUID(),
    confirm: true,
  });
  return { accepted, preview: safePreview };
}
