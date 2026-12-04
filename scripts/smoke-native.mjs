// Smoke-test a packaged native executable with Node removed from PATH.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

function option(name) {
  const index = process.argv.indexOf(name);
  if (index === -1 || !process.argv[index + 1]) throw new Error(`Missing ${name}.`);
  return process.argv[index + 1];
}
const directory = resolve(option("--directory"));
const expectedVersion = option("--expected-version");
const provenance = JSON.parse(readFileSync(join(directory, "provenance.json"), "utf8"));
const executable = join(directory, provenance.executable.name);
const actualSha = createHash("sha256").update(readFileSync(executable)).digest("hex");
if (actualSha !== provenance.executable.sha256) throw new Error("Executable bytes do not match provenance.json.");
if (provenance.executable.platform !== process.platform || provenance.executable.architecture !== process.arch) throw new Error(`Provenance target ${provenance.executable.platform}-${provenance.executable.architecture} does not match host ${process.platform}-${process.arch}.`);

const emptyPath = mkdtempSync(join(tmpdir(), "service-lassoctl-no-node-"));
const environment = { PATH: emptyPath, HOME: emptyPath, USERPROFILE: emptyPath };
if (process.platform === "win32") { environment.SystemRoot = process.env.SystemRoot; environment.TEMP = process.env.TEMP; environment.TMP = process.env.TMP; }
const run = (args) => execFileSync(executable, args, { env: environment, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const version = run(["--version"]).trim();
if (version !== expectedVersion) throw new Error(`Expected version ${expectedVersion}; native executable printed ${version}.`);
const help = run(["--help"]);
for (const word of ["service", "completion"]) if (!help.includes(word)) throw new Error(`Native --help output is missing "${word}".`);
run(["completion", "bash"]);
console.log(JSON.stringify({ executable: provenance.executable.name, version, sha256: actualSha, platform: process.platform, architecture: process.arch, smoke: "passed" }));
