import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const phrase = "confirm service-remove-retain-data " + "a".repeat(32);
const envelope = data => ({
  contractVersion: "service-lasso-operator.v2",
  requestId: "request-removal",
  generatedAt: "2030-01-01T00:00:00.000Z",
  data,
});

function run(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("exit", code => resolve({ code, stdout, stderr }));
  });
}

function removalForm({ available = true, reasonCode = null, expectedRevision = "service-removal-revision-1" } = {}) {
  const disposition = code => code === "runtime_artifacts" ? available ? "eligible_remove" : "unknown" : "retain";
  return {
    serviceId: "demo",
    definitionRevision: "definition-1",
    generation: "generation-1",
    categories: ["runtime_artifacts", "config", "userdata", "backups", "logs", "private_recovery"].map(code => ({ code, disposition: disposition(code) })),
    availability: { supported: true, available, reasonCode },
    expectedRevision: available ? expectedRevision : null,
  };
}

function operation(status, phase, outcome, updatedAt) {
  return {
    operationId: "removal-operation-0001",
    actionId: "service_remove_retain_data",
    serviceId: "demo",
    targets: ["demo"],
    status,
    phase,
    outcome,
    correlationId: "correlation-removal-1",
    createdAt: "2030-01-01T00:00:00.000Z",
    updatedAt,
    expiresAt: "2030-01-02T00:00:00.000Z",
    cancellationSupported: false,
  };
}

async function fixture({ form = removalForm(), outcome = "succeeded" } = {}) {
  const calls = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    let raw = "";
    for await (const chunk of request) raw += chunk;
    calls.push({ method: request.method, path: url.pathname, body: raw ? JSON.parse(raw) : null });
    const send = data => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(envelope(data)));
    };
    if (url.pathname === "/api/operator/v2/services/demo/removal-form") return send(form);
    if (url.pathname === "/api/operator/v2/services/demo/preview") return send({
      planId: "removal-plan-1",
      serviceId: "demo",
      actionId: "service_remove_retain_data",
      definitionRevision: "definition-1",
      expectedRevision: "service-removal-revision-1",
      generation: "generation-1",
      modelEpoch: "generation-1",
      targets: ["demo"],
      effects: ["detach_registration", "remove_eligible_artifact", "retain_data", "retain_recovery"],
      availability: { supported: true, available: true, reasonCode: null },
      confirmation: { required: true, id: "removal-confirmation-1", phraseKey: phrase, expiresAt: "2030-01-01T00:01:00.000Z" },
      expiresAt: "2030-01-01T00:01:00.000Z",
    });
    if (url.pathname === "/api/operator/v2/services/demo/execute") return send({
      kind: "accepted",
      operation: operation("running", "executing", null, "2030-01-01T00:00:01.000Z"),
    });
    if (url.pathname === "/api/operator/v2/operations/removal-operation-0001") return send({
      operation: operation(outcome, outcome === "succeeded" ? "completed" : "failed", outcome, "2030-01-01T00:00:02.000Z"),
    });
    response.writeHead(404);
    response.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const environment = { SERVICE_LASSO_CORE_URL: `http://127.0.0.1:${server.address().port}`, SERVICE_LASSO_CORE_TOKEN: "fixture-token" };
  const close = async () => { server.close(); await once(server, "close"); };
  return { calls, environment, close };
}

test("service remove reports the availability reason and never previews or executes", async () => {
  const f = await fixture({ form: removalForm({ available: false, reasonCode: "service_running" }) });
  try {
    const result = await run(["service", "remove", "demo", "--confirm", "--json"], f.environment);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /service_running/);
    assert.deepEqual(f.calls.map(call => `${call.method} ${call.path}`), [
      "GET /api/operator/v2/services/demo/removal-form",
    ]);
    const output = JSON.parse(result.stdout);
    assert.equal(output.availability.reasonCode, "service_running");
    assert.equal(output.expectedRevision, null);
  } finally {
    await f.close();
  }
});

test("service remove requires --confirm before preview or execute", async () => {
  const f = await fixture();
  try {
    const result = await run(["service", "remove", "demo"], f.environment);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /confirmation_required/);
    assert.deepEqual(f.calls.map(call => `${call.method} ${call.path}`), [
      "GET /api/operator/v2/services/demo/removal-form",
    ]);
  } finally {
    await f.close();
  }
});

test("service remove previews retained and removed categories then polls the durable operation", async () => {
  const f = await fixture();
  try {
    const result = await run(["service", "remove", "demo", "--confirm"], f.environment);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /removed: runtime_artifacts/);
    assert.match(result.stdout, /retained: config, userdata, backups, logs, private_recovery/);
    assert.match(result.stdout, /effects: detach_registration, remove_eligible_artifact, retain_data, retain_recovery/);
    assert.deepEqual(f.calls.map(call => `${call.method} ${call.path}`), [
      "GET /api/operator/v2/services/demo/removal-form",
      "POST /api/operator/v2/services/demo/preview",
      "POST /api/operator/v2/services/demo/execute",
      "GET /api/operator/v2/operations/removal-operation-0001",
    ]);
    assert.deepEqual(f.calls[1].body, {
      actionId: "service_remove_retain_data",
      definitionRevision: "definition-1",
      expectedRevision: "service-removal-revision-1",
      input: { retainData: true },
    });
    const execution = f.calls[2].body;
    assert.equal(execution.actionId, "service_remove_retain_data");
    assert.equal(execution.planId, "removal-plan-1");
    assert.equal(execution.expectedRevision, "service-removal-revision-1");
    assert.equal(execution.confirmationId, "removal-confirmation-1");
    assert.equal(execution.confirmationResponse, phrase);
    assert.equal(execution.confirm, true);
    assert.match(execution.idempotencyKey, /^[a-f0-9-]{36}$/);
    assert.equal(Object.keys(execution).sort().join(","), "actionId,confirm,confirmationId,confirmationResponse,expectedRevision,idempotencyKey,planId");
    assert.match(result.stdout, /"outcome": "succeeded"/);
  } finally {
    await f.close();
  }
});

test("service remove --json prints one sanitized removal result", async () => {
  const f = await fixture();
  try {
    const result = await run(["service", "remove", "demo", "--confirm", "--json"], f.environment);
    assert.equal(result.code, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.serviceId, "demo");
    assert.ok(output.categories.some(row => row.code === "runtime_artifacts" && row.disposition === "eligible_remove"));
    assert.deepEqual(output.preview.effects, ["detach_registration", "remove_eligible_artifact", "retain_data", "retain_recovery"]);
    assert.equal(output.operation.outcome, "succeeded");
    assert.equal(output.preview.confirmation.required, true);
    assert.equal(result.stdout.includes(phrase), false, "the confirmation phrase must not be printed");
  } finally {
    await f.close();
  }
});

test("service remove exits nonzero and keeps the readback when the operation fails", async () => {
  const f = await fixture({ outcome: "failed" });
  try {
    const result = await run(["service", "remove", "demo", "--confirm", "--json"], f.environment);
    assert.equal(result.code, 1);
    assert.match(result.stderr, /operation ended with failed/);
    assert.equal(JSON.parse(result.stdout).operation.outcome, "failed");
    assert.equal(f.calls.at(-1).path, "/api/operator/v2/operations/removal-operation-0001");
  } finally {
    await f.close();
  }
});
