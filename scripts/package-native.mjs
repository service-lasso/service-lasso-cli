// Build the host-native service-lassoctl executable as a plain Node single
// executable application (SEA): bundle dist/sea-entry.js with esbuild, inject
// the SEA blob into a copy of the running Node binary with postject, and
// (on macOS) re-sign ad hoc. Writes the executable and provenance.json.
import { build } from "esbuild";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { basename, dirname, join, resolve } from "node:path";

const nodeVersion = "22.23.2";
const fuse = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const SUPPORTED_NATIVE_TARGETS = ["win32-x64", "win32-arm64", "linux-x64", "linux-arm64", "darwin-arm64", "darwin-x64"];

function argument(name) {
  const index = process.argv.indexOf(name);
  if (index === -1 || !process.argv[index + 1]) throw new Error(`Missing required ${name} argument.`);
  return process.argv[index + 1];
}
function command(file, args, cwd = root) {
  const result = spawnSync(file, args, { cwd, encoding: "utf8" });
  if (result.status !== 0 || result.error) throw new Error(`${basename(file)} failed: ${result.error?.message ?? result.stderr ?? result.stdout}`);
}
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

if (process.versions.node !== nodeVersion) throw new Error(`Node ${nodeVersion} is required; found ${process.versions.node}.`);
const target = `${process.platform}-${process.arch}`;
if (!SUPPORTED_NATIVE_TARGETS.includes(target)) throw new Error(`Unsupported native SEA target ${target}; supported: ${SUPPORTED_NATIVE_TARGETS.join(", ")}.`);

const output = resolve(argument("--output"));
const sourceSha = argument("--source-sha");
const version = argument("--version");
if (!/^[0-9a-f]{40}$/i.test(sourceSha)) throw new Error("--source-sha must be a full 40-character Git SHA.");

const executableName = process.platform === "win32" ? "service-lassoctl.exe" : "service-lassoctl";
const bundle = join(output, "service-lassoctl.cjs");
const blob = join(output, "service-lassoctl.blob");
const executable = join(output, executableName);
const seaConfig = join(output, "sea-config.json");

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await build({
  bundle: true,
  entryPoints: [join(root, "dist", "sea-entry.js")],
  format: "cjs",
  outfile: bundle,
  platform: "node",
  target: "node22",
  nodePaths: [join(root, "node_modules")],
  alias: { commander: join(root, "node_modules", "commander", "index.js") },
  define: { "process.env.SERVICE_LASSO_CANDIDATE_VERSION": JSON.stringify(version) },
  legalComments: "none",
});
await writeFile(seaConfig, `${JSON.stringify({ main: bundle, output: blob, disableExperimentalSEAWarning: true, useCodeCache: false }, null, 2)}\n`);
command(process.execPath, ["--experimental-sea-config", seaConfig]);
await copyFile(process.execPath, executable);
if (process.platform === "darwin") command("codesign", ["--remove-signature", executable]);
const postjectArgs = [join(root, "node_modules", "postject", "dist", "cli.js"), executable, "NODE_SEA_BLOB", blob, "--sentinel-fuse", fuse];
if (process.platform === "darwin") postjectArgs.push("--macho-segment-name", "NODE_SEA");
command(process.execPath, postjectArgs);
if (process.platform === "darwin") command("codesign", ["--sign", "-", executable]);
await rm(bundle, { force: true });
await rm(blob, { force: true });
await rm(seaConfig, { force: true });

const provenance = {
  schemaVersion: 2,
  command: "service-lassoctl",
  version,
  source: { commit: sourceSha },
  executable: { name: executableName, sha256: sha256(await readFile(executable)), platform: process.platform, architecture: process.arch },
  tools: { node: nodeVersion },
};
await writeFile(join(output, "provenance.json"), `${JSON.stringify(provenance, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(provenance)}\n`);
