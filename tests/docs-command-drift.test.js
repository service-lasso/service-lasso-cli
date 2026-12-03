import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";

const cli = [process.execPath, "dist/index.js"];
const docs = ["README.md", "docs/durable-operator-workflows.md"];

function help(...args) {
  const result = spawnSync(cli[0], [...cli.slice(1), ...args, "--help"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("issue #72: user docs do not show removed lifecycle commands or flags", async () => {
  for (const file of docs) {
    const text = await readFile(file, "utf8");
    assert.doesNotMatch(text, /service-lassoctl service (start|stop|restart)\b/, `${file} shows a removed service lifecycle command`);
    assert.doesNotMatch(text, /--confirmation-phrase\b/, `${file} uses --confirmation-phrase`);
    assert.doesNotMatch(text, /--wait-ms\b/, `${file} uses --wait-ms`);
    assert.doesNotMatch(text, /operator (preview|execute) (start|stop|restart)\b/, `${file} puts the action before the service id`);
    assert.doesNotMatch(text, /operator operation get\b/, `${file} uses a non-existent "operation get" subcommand`);
  }
  const removed = spawnSync(cli[0], [...cli.slice(1), "service", "start", "echo-service", "--confirm"], { encoding: "utf8" });
  assert.equal(removed.status, 1);
  assert.match(removed.stderr, /unknown command 'start'/);
});

test("issue #72: every flag documented for operator commands exists in the CLI", async () => {
  const commands = ["preview", "execute", "operation", "cancel", "availability", "detail", "services"];
  const flags = Object.fromEntries(commands.map((name) => [name, new Set(help("operator", name).match(/--[a-z][a-z-]*/g) ?? [])]));
  let checked = 0;
  for (const file of docs) {
    const text = await readFile(file, "utf8");
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/service-lassoctl operator ([a-z]+)\b(.*)$/);
      if (!match || !flags[match[1]]) continue;
      for (const flag of match[2].match(/--[a-z][a-z-]*/g) ?? []) {
        assert.ok(flags[match[1]].has(flag), `${file}: "operator ${match[1]}" has no ${flag} flag (line: ${line.trim()})`);
        checked += 1;
      }
    }
  }
  assert.ok(checked >= 10, `expected documented operator flags to be checked, saw ${checked}`);
});
