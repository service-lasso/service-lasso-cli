import { mkdir, writeFile, lstat } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { CliError } from "./errors.js";
import { AcceptedTemplateBundle, acceptedTemplateFiles, loadAcceptedTemplateBundle, requireAcceptedTemplateIdentity, templateContractPreview } from "./template.js";
export interface ServiceScaffoldOptions { id: string; directory: string; name?: string; dryRun?: boolean; templateRoot?: string; }
export interface ServiceScaffoldResult { directory: string; files: string[]; dryRun: boolean; }
export function validateServiceId(id: string): string { if (!/^[a-z][a-z0-9-]{1,63}$/.test(id)) throw new CliError("invalid_service_id", "Service id must use lowercase letters, numbers, and hyphens (2-64 characters)."); return id; }
export function previewServiceScaffold(options: ServiceScaffoldOptions): Record<string, unknown> { return { directory: resolve(options.directory), serviceId: validateServiceId(options.id), dryRun: true, files: [], writes: false, runtimeMutation: false, template: templateContractPreview() }; }
export function scaffoldFiles(options: ServiceScaffoldOptions): Record<string, string> { validateServiceId(options.id); return requireAcceptedTemplateIdentity(); }
// Plain exclusive-create writer: the destination directory must not exist,
// its parent must exist, and every file is created with "wx" so nothing that
// already exists (including a symlink or junction) is followed or replaced.
async function writeScaffold(destination: string, files: Awaited<ReturnType<typeof acceptedTemplateFiles>>): Promise<void> {
  const code = (error: unknown): string => (error as NodeJS.ErrnoException)?.code ?? "";
  try { await mkdir(destination); } catch (error) {
    const reason = code(error) === "EEXIST" ? "destination_exists" : code(error) === "ENOENT" ? "parent_missing" : code(error) === "EACCES" || code(error) === "EPERM" ? "permission_denied" : "write_rejected";
    throw new CliError(`confined_writer_${reason}`, "The project destination could not be created through the confined writer.");
  }
  try {
    for (const file of files) {
      const path = resolve(destination, file.path);
      await mkdir(dirname(path), { recursive: true });
      const parent = await lstat(dirname(path));
      if (!parent.isDirectory() || parent.isSymbolicLink()) throw new Error("unsafe parent");
      await writeFile(path, file.bytes, { flag: "wx", mode: file.mode });
    }
  } catch (error) {
    throw new CliError(code(error) === "EACCES" || code(error) === "EPERM" ? "confined_writer_permission_denied" : "confined_writer_write_rejected", "The project destination could not be created through the confined writer.");
  }
}
export async function createServiceScaffold(options: ServiceScaffoldOptions): Promise<ServiceScaffoldResult> { validateServiceId(options.id); const destination = resolve(options.directory); if (!options.templateRoot) return requireAcceptedTemplateIdentity(); const bundle = await loadAcceptedTemplateBundle(options.templateRoot); return materializeAcceptedTemplate(destination, bundle, Boolean(options.dryRun)); }
/** Materialize only a bundle already admitted by the source-owned resolver. */
export async function materializeAcceptedTemplate(destinationInput: string, bundle: AcceptedTemplateBundle, dryRun = false): Promise<ServiceScaffoldResult> {
  const destination = resolve(destinationInput), files = await acceptedTemplateFiles(bundle);
  if (dryRun) return { directory: destination, files: files.map(file => file.path), dryRun: true };
  if (files.some(file => !resolve(destination, file.path).startsWith(destination + sep) || relative(destination, resolve(destination, file.path)).startsWith(".."))) throw new CliError("invalid_template_bundle", "Template inventory contains an unsafe path.");
  try { await writeScaffold(destination, files); } catch (error) { if (error instanceof CliError && error.code.startsWith("confined_writer_")) throw error; throw new CliError("unsafe_scaffold_destination", "The project destination could not be created through the confined writer."); }
  return { directory: destination, files: files.map(file => file.path), dryRun: false };
}
