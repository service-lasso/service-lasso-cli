import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
const node = process.execPath;

test("candidate packager creates a checksum-bound Node 22 archive and clean-consumer smoke passes", async () => {
  const output = await mkdtemp(join(tmpdir(), "service-lassoctl-candidate-"));
  const sourceSha = "0123456789abcdef0123456789abcdef01234567";
  const version = "0.1.0-dev.0123456";
  try {
    execFileSync(node, ["scripts/package-candidate.mjs", "--output", output, "--version", version, "--source-sha", sourceSha], { encoding: "utf8" });
    const record = JSON.parse(await readFile(join(output, "candidate.json"), "utf8"));
    assert.equal(record.source.commit, sourceSha);
    assert.equal(record.package.command, "service-lassoctl");
    assert.equal(record.assets[0].name, `service-lassoctl-${version}.tgz`);
    execFileSync(node, ["scripts/smoke-candidate.mjs", "--directory", output, "--expected-version", version, "--expected-source-sha", sourceSha], { encoding: "utf8" });
  } finally {
    await rm(output, { recursive: true, force: true });
  }
});

