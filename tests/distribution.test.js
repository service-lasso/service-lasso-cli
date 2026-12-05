import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { stampPortableVersion } from "../scripts/portable-version.mjs";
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

test("the staged portable command and manifest both use the stable release tag", async () => {
  const stage = await mkdtemp(join(tmpdir(), "service-lassoctl-portable-"));
  const version = "2026.12.6-0123456";
  try {
    const sourceManifest = await readFile("package.json", "utf8");
    await cp("dist", join(stage, "dist"), { recursive: true });
    await cp("package.json", join(stage, "package.json"));
    await mkdir(join(stage, "node_modules"));
    await cp("node_modules/commander", join(stage, "node_modules", "commander"), { recursive: true });

    await stampPortableVersion(stage, version);
    const manifest = JSON.parse(await readFile(join(stage, "package.json"), "utf8"));
    assert.equal(manifest.version, version);
    const reported = execFileSync(node, [join(stage, "dist", "index.js"), "--version"], {
      encoding: "utf8",
      env: { ...process.env, SERVICE_LASSO_CANDIDATE_VERSION: "should-not-override-the-package" },
    });
    assert.equal(reported.trim(), version);
    assert.equal(await readFile("package.json", "utf8"), sourceManifest);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
});

test("portable stamping rejects a duplicate version marker before modifying the staged package", async () => {
  const stage = await mkdtemp(join(tmpdir(), "service-lassoctl-portable-"));
  const manifest = '{"version":"0.1.0"}';
  try {
    await mkdir(join(stage, "dist"));
    await writeFile(join(stage, "package.json"), manifest);
    const marker = '.version(process.env.SERVICE_LASSO_CANDIDATE_VERSION ?? "0.1.0")';
    const entry = `program${marker}; other${marker};`;
    await writeFile(join(stage, "dist", "index.js"), entry);
    await assert.rejects(stampPortableVersion(stage, "2026.12.6-0123456"), /exactly one source marker/);
    assert.equal(await readFile(join(stage, "package.json"), "utf8"), manifest);
    assert.equal(await readFile(join(stage, "dist", "index.js"), "utf8"), entry);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
});

