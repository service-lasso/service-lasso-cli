import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function stampPortableVersion(stage, version) {
  if (!/^\d+\.\d+\.\d+-(?:dev\.)?[a-f0-9]{7}$/iu.test(version)) {
    throw new Error("Expected a release or development-candidate version.");
  }
  const manifestPath = join(stage, "package.json");
  const entryPath = join(stage, "dist", "index.js");
  const [manifestText, entry] = await Promise.all([
    readFile(manifestPath, "utf8"),
    readFile(entryPath, "utf8"),
  ]);
  const manifest = JSON.parse(manifestText);
  const marker = `.version(process.env.SERVICE_LASSO_CANDIDATE_VERSION ?? ${JSON.stringify(manifest.version)})`;
  if (entry.split(marker).length !== 2) {
    throw new Error("Portable version transform requires exactly one source marker.");
  }
  await writeFile(entryPath, entry.replace(marker, `.version(${JSON.stringify(version)})`), { mode: 0o600 });
  await writeFile(manifestPath, `${JSON.stringify({ ...manifest, version }, null, 2)}\n`, { mode: 0o600 });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , stage, version, ...extra] = process.argv;
  if (!stage || !version || extra.length) throw new Error("Usage: portable-version.mjs STAGED_PACKAGE VERSION");
  await stampPortableVersion(stage, version);
}
