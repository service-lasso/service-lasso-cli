import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cli = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const at = "2030-01-01T00:00:00.000Z";
const phrase = "confirm service-start " + "a".repeat(32);
const registrationId = "sro_" + "a".repeat(32);

function envelope(data) {
  return { contractVersion: "service-lasso-operator.v2", requestId: "request-v2", generatedAt: at, data };
}

function acceptedOperation() {
  return {
    operation: {
      operationId: "operation-fixture-0001", actionId: "service_start", serviceId: "demo",
      targets: ["demo"], status: "running", phase: "executing", outcome: null,
      correlationId: "correlation-1", createdAt: at, updatedAt: at,
      expiresAt: "2030-01-02T00:00:00.000Z", cancellationSupported: false,
    },
  };
}

async function startFixture(options = {}) {
  const calls = [];
  const state = { approved: false };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    calls.push({ method: request.method, path: url.pathname, body });
    const send = (data, status = 200) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(data));
    };
    if (url.pathname === "/api/v1/trust/certificates" && request.method === "GET") {
      return send({ certificates: [{ id: "publisher-a", name: "Publisher", kind: "publisher", status: "active", fingerprint: "abc", expiresAt: "2031-01-01T00:00:00.000Z", daysUntilExpiry: 365, expiryStatus: "valid" }] });
    }
    if (url.pathname === "/api/v1/trust/services" && request.method === "GET") {
      return send({ services: [{ serviceId: "demo", approvalStatus: "awaiting_approval", certExpiryStatus: "valid", allowInsecureExecution: false, allowInsecureUpdates: false }] });
    }
    if (url.pathname.startsWith("/api/v1/trust/services/") && url.pathname.endsWith("/approve")) {
      if (request.method !== "POST" || !body || Object.keys(body).some((key) => !["approvalMethod", "reason"].includes(key))) return send({ code: "invalid_request" }, 400);
      if (options.rejectApprove) return send({ code: options.rejectApprove }, 409);
      state.approved = true;
      return send({ service: { serviceId: "demo", approvalStatus: "approved", publisherId: "publisher-a", allowInsecureExecution: false, allowInsecureUpdates: false }, approvalMethod: body.approvalMethod, auditEvent: { action: "trust.publisher.approved" } });
    }
    if (url.pathname.startsWith("/api/v1/trust/publishers/") && url.pathname.endsWith("/revoke")) {
      if (request.method !== "POST" || !body || Object.keys(body).some((key) => key !== "reason")) return send({ code: "invalid_request" }, 400);
      return send({ publisherId: "publisher-a", revoked: true, auditEvent: { action: "trust.publisher.revoked" } });
    }
    if (url.pathname.startsWith("/api/v1/trust/services/") && url.pathname.endsWith("/insecure")) {
      if (request.method !== "POST" || !body || Object.keys(body).some((key) => !["allowInsecureExecution", "allowInsecureUpdates", "reason"].includes(key)) || !("allowInsecureExecution" in body || "allowInsecureUpdates" in body)) return send({ code: "invalid_request" }, 400);
      return send({ service: { serviceId: "demo", approvalStatus: "approved", ...body }, auditEvent: { action: "trust.service.insecure_updated" } });
    }
    if (url.pathname === "/api/operator/v2/services/demo/lifecycle-availability") {
      const grant = { supported: true, available: true, reasonCode: null };
      return send(envelope({
        serviceId: "demo", definitionRevision: "definition-1",
        capabilities: [{ id: "service_start", availability: grant }],
        mutationBindings: [{ actionId: "service_start", expectedRevision: "definition-1", availability: grant }],
      }));
    }
    if (url.pathname === "/api/operator/v2/services/demo/preview") {
      return send(envelope({
        planId: "plan-1", serviceId: "demo", actionId: "service_start",
        definitionRevision: "definition-1", expectedRevision: "definition-1",
        confirmation: { required: true, id: "confirmation-1", phraseKey: phrase, expiresAt: "2030-01-01T00:01:00.000Z" },
        expiresAt: "2030-01-01T00:01:00.000Z",
      }));
    }
    if (url.pathname === "/api/operator/v2/services/demo/execute") {
      if (!state.approved) return send({ error: "awaiting_approval" }, 409);
      return send(envelope({ kind: "accepted", ...acceptedOperation() }));
    }
    if (url.pathname === "/api/runtime/actions/importService") {
      return send({ operation: {
        id: registrationId, kind: "service_registration", status: "completed", replayed: false,
        actorId: "actor", repo: "owner/repo", tag: "v1", sourceCommit: "a".repeat(40),
        serviceId: "demo", version: "1.0.0", createdAt: at, completedAt: at, errorCode: null,
      } });
    }
    return send({ error: "not_found" }, 404);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    calls,
    state,
    async stop() {
      server.close();
      server.closeAllConnections();
    },
  };
}

function runCli(args, baseUrl) {
  return new Promise((resolve, reject) => {
    const environment = { ...process.env, SERVICE_LASSO_CORE_URL: baseUrl, SERVICE_LASSO_CORE_TOKEN: "fixture-token" };
    delete environment.SERVICE_LASSO_CLI_LOCAL_ADMIN_TOKEN;
    const child = spawn(process.execPath, [cli, ...args], { env: environment });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

const executeArgs = [
  "operator", "execute", "demo", "--plan-id", "plan-1", "--idempotency-key", "explicit-key-1",
  "--confirmation-id", "confirmation-1", "--confirmation-response", phrase,
  "--expected-revision", "definition-1", "--confirm", "--json",
];
const registerArgs = [
  "service", "register", "--repo", "owner/repo", "--tag", "v1",
  "--expected-commit", "a".repeat(40), "--expected-manifest-sha256", "b".repeat(64),
  "--idempotency-key", "registration-key-1", "--confirm", "--json",
];

test("operator execute surfaces awaiting_approval without silently approving", async () => {
  const fixture = await startFixture();
  try {
    const result = await runCli(executeArgs, fixture.baseUrl);
    assert.equal(result.code, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Error \[awaiting_approval\]/);
    assert.match(result.stderr, /trust approve/);
    assert.match(result.stderr, /--auto-approve/);
    assert.equal(fixture.calls.filter((call) => call.path.endsWith("/approve")).length, 0);
  } finally {
    await fixture.stop();
  }
});

test("operator execute --auto-approve approves then executes", async () => {
  const fixture = await startFixture();
  try {
    const result = await runCli([...executeArgs, "--auto-approve"], fixture.baseUrl);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(fixture.calls.map((call) => call.path), [
      "/api/v1/trust/services/demo/approve",
      "/api/operator/v2/services/demo/execute",
    ]);
    assert.deepEqual(fixture.calls[0].body, { approvalMethod: "auto_approved" });
    assert.equal(JSON.parse(result.stdout).operation.operationId, "operation-fixture-0001");
  } finally {
    await fixture.stop();
  }
});

test("operator run --auto-approve approves before preview and execution", async () => {
  const fixture = await startFixture();
  try {
    const result = await runCli(["operator", "run", "demo", "service_start", "--confirm", "--auto-approve", "--json"], fixture.baseUrl);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(fixture.calls.map((call) => call.path), [
      "/api/v1/trust/services/demo/approve",
      "/api/operator/v2/services/demo/lifecycle-availability",
      "/api/operator/v2/services/demo/preview",
      "/api/operator/v2/services/demo/execute",
    ]);
    assert.deepEqual(fixture.calls[0].body, { approvalMethod: "auto_approved" });
  } finally {
    await fixture.stop();
  }
});

test("auto-approval rejection aborts before lifecycle execution", async () => {
  const fixture = await startFixture({ rejectApprove: "certificate_expired" });
  try {
    const result = await runCli([...executeArgs, "--auto-approve"], fixture.baseUrl);
    assert.equal(result.code, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Error \[certificate_expired\]/);
    assert.equal(fixture.calls.some((call) => call.path.endsWith("/execute")), false);
  } finally {
    await fixture.stop();
  }
});

test("service register --auto-approve sends autoApprove true and omits it otherwise", async () => {
  const fixture = await startFixture();
  try {
    const automatic = await runCli([...registerArgs, "--auto-approve"], fixture.baseUrl);
    assert.equal(automatic.code, 0, automatic.stderr);
    const automaticBody = fixture.calls.at(-1).body;
    assert.equal(automaticBody.autoApprove, true);
    assert.equal(automaticBody.confirm, true);
    assert.equal("json" in automaticBody, false);
    const manual = await runCli(registerArgs, fixture.baseUrl);
    assert.equal(manual.code, 0, manual.stderr);
    const manualBody = fixture.calls.at(-1).body;
    assert.equal("autoApprove" in manualBody, false);
  } finally {
    await fixture.stop();
  }
});

test("trust reads return certificate expiry and service approval rows", async () => {
  const fixture = await startFixture();
  try {
    const certificates = await runCli(["trust", "certificates", "--json"], fixture.baseUrl);
    assert.equal(certificates.code, 0, certificates.stderr);
    assert.equal(fixture.calls.at(-1).path, "/api/v1/trust/certificates");
    assert.equal(JSON.parse(certificates.stdout).certificates[0].expiryStatus, "valid");
    assert.equal(JSON.parse(certificates.stdout).certificates[0].daysUntilExpiry, 365);
    const services = await runCli(["trust", "services", "--json"], fixture.baseUrl);
    assert.equal(services.code, 0, services.stderr);
    assert.equal(fixture.calls.at(-1).path, "/api/v1/trust/services");
    assert.equal(JSON.parse(services.stdout).services[0].approvalStatus, "awaiting_approval");
    assert.equal(JSON.parse(services.stdout).services[0].certExpiryStatus, "valid");
  } finally {
    await fixture.stop();
  }
});

test("trust mutations require --confirm and send declared bodies", async () => {
  const fixture = await startFixture();
  try {
    for (const args of [
      ["trust", "approve", "demo"],
      ["trust", "revoke", "publisher-a"],
      ["trust", "insecure", "demo", "--reason", "test"],
    ]) {
      const before = fixture.calls.length;
      const denied = await runCli([...args, "--json"], fixture.baseUrl);
      assert.equal(denied.code, 1);
      assert.equal(denied.stdout, "");
      assert.match(denied.stderr, /Error \[confirmation_required\]/);
      assert.equal(fixture.calls.length, before);
    }
    const approve = await runCli(["trust", "approve", "demo", "--auto-approve", "--confirm", "--json"], fixture.baseUrl);
    assert.equal(approve.code, 0, approve.stderr);
    assert.equal(fixture.calls.at(-1).path, "/api/v1/trust/services/demo/approve");
    assert.deepEqual(fixture.calls.at(-1).body, { approvalMethod: "auto_approved" });
    const operatorApprove = await runCli(["trust", "approve", "demo", "--confirm", "--json"], fixture.baseUrl);
    assert.equal(operatorApprove.code, 0, operatorApprove.stderr);
    assert.deepEqual(fixture.calls.at(-1).body, { approvalMethod: "operator" });
    const revoke = await runCli(["trust", "revoke", "publisher-a", "--confirm", "--json"], fixture.baseUrl);
    assert.equal(revoke.code, 0, revoke.stderr);
    assert.equal(fixture.calls.at(-1).path, "/api/v1/trust/publishers/publisher-a/revoke");
    const insecure = await runCli([
      "trust", "insecure", "demo", "--execution", "on", "--updates", "off", "--reason", "local lab", "--confirm", "--json",
    ], fixture.baseUrl);
    assert.equal(insecure.code, 0, insecure.stderr);
    assert.equal(fixture.calls.at(-1).path, "/api/v1/trust/services/demo/insecure");
    assert.deepEqual(fixture.calls.at(-1).body, { reason: "local lab", allowInsecureExecution: true, allowInsecureUpdates: false });
    assert.equal(JSON.parse(insecure.stdout).service.allowInsecureExecution, true);
    const updatesOnly = await runCli(["trust", "insecure", "demo", "--updates", "on", "--reason", "test", "--confirm", "--json"], fixture.baseUrl);
    assert.equal(updatesOnly.code, 0, updatesOnly.stderr);
    assert.deepEqual(fixture.calls.at(-1).body, { reason: "test", allowInsecureUpdates: true });
  } finally {
    await fixture.stop();
  }
});
