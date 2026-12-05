import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { operatorWaitSeconds, runConfirmedOperatorAction, waitForOperatorExecution } from "../dist/operator-execution.js";

const operation = {
  operationId: "operation-a", actionId: "service_start", serviceId: "sample", targets: ["sample"],
  status: "running", phase: "executing", outcome: null, correlationId: "correlation-a",
  createdAt: "2026-12-05T13:00:00.000Z", updatedAt: "2026-12-05T13:00:01.000Z",
  expiresAt: "2026-12-05T13:10:00.000Z", cancellationSupported: false,
};

test("bounded wait validates options before executing", () => {
  assert.equal(operatorWaitSeconds(undefined, undefined), undefined);
  assert.equal(operatorWaitSeconds(true, undefined), 60);
  assert.equal(operatorWaitSeconds(true, "600"), 600);
  for (const invalid of ["0", "601", "1.5", "Infinity", "1e2"]) {
    assert.throws(() => operatorWaitSeconds(true, invalid), { code: "invalid_timeout" });
  }
  assert.throws(() => operatorWaitSeconds(false, "5"), { code: "invalid_timeout" });
});

test("wait reads the same durable operation until its terminal outcome", async () => {
  const final = { ...operation, status: "succeeded", outcome: "succeeded", phase: "completed" };
  let reads = 0;
  const result = await waitForOperatorExecution({ operation }, async (id, signal) => {
    assert.equal(id, operation.operationId);
    assert.equal(signal.aborted, false);
    return { operation: ++reads === 1 ? operation : final };
  }, 2);
  assert.deepEqual(result, { operation: final });
  assert.equal(reads, 2);
});

test("wait rejects a different operation identity and bounds a hanging read", async () => {
  await assert.rejects(waitForOperatorExecution({ operation }, async () => ({
    operation: { ...operation, correlationId: "different" },
  }), 1), { code: "invalid_core_response" });
  let abortedSignal;
  await assert.rejects(waitForOperatorExecution({ operation }, async (_id, signal) => {
    abortedSignal = signal;
    await delay(3000, undefined, { signal });
  }, 0.03), { code: "operation_timeout" });
  assert.equal(abortedSignal?.aborted, true);
});

test("one-step execution uses only the bound Core plan and never echoes the phrase", async () => {
  const expected = { service: "sample", action: "service_start", revision: "revision-a" };
  const phrase = "confirm service-start " + "a".repeat(32);
  const preview = {
    serviceId: expected.service, actionId: expected.action, definitionRevision: expected.revision,
    expectedRevision: expected.revision, planId: "plan-a", confirmation: {
      required: true, id: "confirmation-a", phraseKey: phrase, expiresAt: operation.expiresAt,
    },
  };
  const calls = [];
  const core = {
    async operatorV2LifecycleAvailability(target) {
      assert.equal(target, expected.service);
      const availability = { supported: true, available: true, reasonCode: null };
      return {
        serviceId: expected.service, definitionRevision: expected.revision,
        capabilities: [{ id: expected.action, availability }],
        mutationBindings: [{ actionId: expected.action, expectedRevision: expected.revision, availability }],
      };
    },
    async operatorV2Preview(target, body) {
      assert.equal(target, expected.service);
      assert.deepEqual(body, {
        actionId: expected.action, definitionRevision: expected.revision, expectedRevision: expected.revision, input: {},
      });
      return preview;
    },
    async operatorV2Execute(target, body) {
      assert.equal(target, expected.service);
      assert.equal(body.planId, preview.planId);
      assert.equal(body.expectedRevision, preview.expectedRevision);
      assert.equal(body.confirmationId, preview.confirmation.id);
      assert.equal(body.confirmationResponse, phrase);
      assert.match(body.idempotencyKey, /^[a-f0-9-]{36}$/);
      calls.push("execute");
      return { operation };
    },
  };
  const display = (service, action) => {
    assert.deepEqual([service, action], [expected.service, expected.action]);
    calls.push("confirm");
  };
  assert.deepEqual(await runConfirmedOperatorAction(core, expected.service, expected.action, display), { operation });
  assert.deepEqual(calls, ["confirm", "execute"]);
  preview.confirmation.phraseKey = "confirm service-start extra " + "a".repeat(32);
  await assert.rejects(runConfirmedOperatorAction(core, expected.service, expected.action, display), { code: "invalid_core_response" });
  assert.deepEqual(calls, ["confirm", "execute"]);
});


test("one-step execution rejects missing, denied, unsupported, and stale action bindings before preview", async () => {
  const available = { supported: true, available: true, reasonCode: null };
  const denied = { supported: true, available: false, reasonCode: "permission_denied" };
  const unsupported = { supported: false, available: false, reasonCode: "unsupported_capability" };
  const capability = { id: "service_start", availability: available };
  const binding = { actionId: "service_start", expectedRevision: "revision-a", availability: available };
  const invalid = [
    { capabilities: [] },
    { capabilities: [{ ...capability, availability: denied }] },
    { capabilities: [{ ...capability, availability: unsupported }] },
    { mutationBindings: [] },
    { mutationBindings: [{ ...binding, availability: denied }] },
    { mutationBindings: [{ ...binding, expectedRevision: "old-revision" }] },
  ];
  for (const override of invalid) {
    const core = {
      async operatorV2LifecycleAvailability() {
        return {
          serviceId: "sample", definitionRevision: "revision-a", capabilities: [capability],
          mutationBindings: [binding], ...override,
        };
      },
      async operatorV2Preview() { assert.fail("unavailable action wrote a preview"); },
      async operatorV2Execute() { assert.fail("unavailable action wrote an execution"); },
    };
    await assert.rejects(runConfirmedOperatorAction(core, "sample", "service_start",
      () => assert.fail("unavailable action displayed confirmation")), { code: "action_unavailable" });
  }
});
