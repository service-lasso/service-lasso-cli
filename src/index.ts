#!/usr/bin/env node
import { Command } from "commander";
import { basename } from "node:path";
import { isSea } from "node:sea";
import { configPath, loadConfig, resolveCoreToken, resolveCoreUrl, resolveLocalAdminToken, saveConfig, updateCoreUrl, validateConnectionName } from "./config.js";
import { CoreClient, LifecycleAction } from "./core-client.js";
import { asCliError, CliError } from "./errors.js";
import { createServiceScaffold, previewServiceScaffold } from "./scaffold.js";
import { completionSource, supportedCompletionShells } from "./completion.js";
import { resolveSharedProfile, type SharedProfileOptions } from "./connection-profile.js";
import { operatorWaitSeconds, runConfirmedOperatorAction, runServiceRemoval, waitForOperatorExecution } from "./operator-execution.js";
import type { OperatorRemovalForm } from "./operator-read-contract.js";

interface Output {
  write(value: string): void;
  error(value: string): void;
}

const output: Output = { write: (value) => process.stdout.write(value), error: (value) => process.stderr.write(value) };

function print(value: unknown, json: boolean, sink = output): void {
  if (json) sink.write(`${JSON.stringify(value, null, 2)}\n`);
  else if (typeof value === "string") sink.write(`${value}\n`);
  else sink.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function createCoreClient(coreUrl?: string, connection?: string, profileOptions: SharedProfileOptions = {}): Promise<CoreClient> {
  const shared = await resolveSharedProfile({ ...profileOptions, coreUrl, connection });
  if (shared) return new CoreClient(shared);
  const config = await loadConfig();
  return new CoreClient({
    baseUrl: resolveCoreUrl({ cliValue: coreUrl, connection, environment: process.env, config }),
    token: resolveCoreToken(),
    localAdminToken: resolveLocalAdminToken(),
  });
}

function requireConfirmation(options: { confirm?: boolean }): void {
  if (!options.confirm) throw new CliError("confirmation_required", "This action changes a running Core instance. Re-run with --confirm after reviewing the target.");
}

function onOff(value: string | undefined, flag: string): boolean | undefined {
  if (value === undefined) return undefined;
  if (value !== "on" && value !== "off") throw new CliError("invalid_options", `${flag} must be on or off.`);
  return value === "on";
}

async function printOperatorExecution(core: CoreClient, accepted: unknown, seconds: number | undefined, json: boolean): Promise<void> {
  if (seconds === undefined) {
    print(accepted, json);
    return;
  }
  const result = await waitForOperatorExecution(accepted, (id, signal) => core.operatorV2Operation(id, signal), seconds);
  print(result, json);
  if (result.operation.outcome !== "succeeded" && result.operation.outcome !== "skipped") {
    throw new CliError("operation_unsuccessful", `Core operation ended with ${result.operation.outcome}.`);
  }
}

export function createProgram(): Command {
  const program = new Command();
  const client = (coreUrl?: string, connection?: string) => createCoreClient(coreUrl, connection, program.opts<SharedProfileOptions>());
  program
    .name("service-lassoctl")
    .description("Automation-first service authoring and Service Lasso Core operations.")
    .version(process.env.SERVICE_LASSO_CANDIDATE_VERSION ?? "0.1.0")
    .option("--core-url <url>", "Service Lasso Core origin; overrides environment and saved config")
    .option("--connections <file>", "read-only TUI connection profile JSON file")
    .option("--profile <name>", "shared TUI profile name")
    .option("--token-env <name>", "shared profile credential environment variable name")
    .option("--connection <name>", "saved Core connection; overrides environment and default connection")
    .showSuggestionAfterError();

  program.command("completion")
    .argument("<shell>", `shell (${supportedCompletionShells.join(", ")})`)
    .description("Print static shell completion source; it never reads Core or local state.")
    .action((shell: string) => {
      if (!supportedCompletionShells.includes(shell as (typeof supportedCompletionShells)[number])) {
        throw new CliError("unsupported_completion_shell", `Unsupported completion shell: ${shell}. Choose powershell, bash, or zsh.`);
      }
      print(completionSource(shell, program), false);
    });

  const config = program.command("config").description("Read and write local CLI configuration.");
  config.command("path").description("Print the config file path.").action(() => print(configPath(), false));
  config.command("get").argument("<key>", "configuration key (core-url)").option("--json", "print JSON").action(async (key: string, options: { json?: boolean }) => {
    if (key !== "core-url") throw new CliError("unknown_config_key", `Unknown configuration key: ${key}`);
    const saved = await loadConfig();
    print({ key, value: resolveCoreUrl({ environment: process.env, config: saved }) }, Boolean(options.json));
  });
  config.command("set").argument("<key>", "configuration key (core-url)").argument("<value>", "configuration value").option("--json", "print JSON").action(async (key: string, value: string, options: { json?: boolean }) => {
    if (key !== "core-url") throw new CliError("unknown_config_key", `Unknown configuration key: ${key}`);
    await updateCoreUrl(value);
    print({ key, value: (await loadConfig()).coreUrl, path: configPath() }, Boolean(options.json));
  });

  const connection = program.command("connection").description("Manage named local Core origins without credentials.");
  connection.command("list").option("--json", "print JSON").description("List saved connection names and origins.").action(async (options: { json?: boolean }) => {
    const saved = await loadConfig();
    const values = Object.entries(saved.connections ?? {}).sort(([left], [right]) => left.localeCompare(right)).map(([name, value]) => ({ name, coreUrl: value.coreUrl, default: saved.defaultConnection === name }));
    print(values, Boolean(options.json));
  });
  connection.command("set").argument("<name>", "connection name").argument("<core-url>", "Core origin").option("--json", "print JSON").description("Save a named Core origin; credentials are never accepted.").action(async (name: string, coreUrl: string, options: { json?: boolean }) => {
    const saved = await loadConfig();
    const safeName = validateConnectionName(name);
    const connections = { ...(saved.connections ?? {}), [safeName]: { coreUrl } };
    await saveConfig({ ...saved, connections, defaultConnection: saved.defaultConnection ?? safeName });
    const updated = await loadConfig();
    print({ name: safeName, coreUrl: updated.connections?.[safeName]?.coreUrl, default: updated.defaultConnection === safeName }, Boolean(options.json));
  });
  connection.command("use").argument("<name>", "saved connection name").option("--json", "print JSON").description("Set the default saved Core connection.").action(async (name: string, options: { json?: boolean }) => {
    const saved = await loadConfig();
    const safeName = validateConnectionName(name);
    if (!saved.connections?.[safeName]) throw new CliError("unknown_connection", "The selected Core connection is not saved locally.");
    await saveConfig({ ...saved, defaultConnection: safeName });
    print({ name: safeName, default: true }, Boolean(options.json));
  });

  const instance = program.command("instance").description("Read a configured Core instance.");
  instance.command("status").description("Read Core health.").option("--json", "print JSON").action(async (options: { json?: boolean }) => {
    const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
    print(await (await client(coreUrl, connection)).health(), Boolean(options.json));
  });
  instance.command("inspect").description("Read Core health, instance identity and API capabilities.").option("--json", "print JSON").action(async (options: { json?: boolean }) => {
    const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
    print(await (await client(coreUrl, connection)).inspect(), Boolean(options.json));
  });

  const operator = program.command("operator").description("Use the operator/v2 contract.");
  operator.command("discovery").option("--json", "print JSON").description("Read operator/v2 discovery.").action(async (options: { json?: boolean }) => {
    const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
    print(await (await client(coreUrl, connection)).operatorV2Discovery(), Boolean(options.json));
  });
  operator.command("services").option("--json", "print JSON").description("List services through operator/v2.").action(async (options: { json?: boolean }) => {
    const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
    print(await (await client(coreUrl, connection)).operatorV2Services(), Boolean(options.json));
  });
  operator.command("detail").argument("<service-id>").option("--json", "print JSON").description("Read service detail through operator/v2.").action(async (serviceId: string, options: { json?: boolean }) => {
    const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
    print(await (await client(coreUrl, connection)).operatorV2Detail(serviceId), Boolean(options.json));
  });
  operator.command("availability").argument("<service-id>").option("--json", "print JSON").description("Read operator/v2 lifecycle availability.").action(async (serviceId: string, options: { json?: boolean }) => {
    const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
    print(await (await client(coreUrl, connection)).operatorV2LifecycleAvailability(serviceId), Boolean(options.json));
  });
  const readLimit = (value: string): number => {
    if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) throw new CliError("invalid_operator_selection", "Limit must be a positive integer within the command's bound.");
    return Number(value);
  };
  operator.command("logs").argument("<service-id>")
    .option("--stream <stream>", "combined, stdout, stderr or declared", "combined")
    .option("--search <text>", "bounded log search")
    .option("--limit <rows>", "at most 50 rows", readLimit, 25).option("--cursor <cursor>", "opaque continuation cursor")
    .option("--json", "print JSON").description("Read a bounded operator log page.")
    .action(async (serviceId: string, options: { stream: string; search?: string; limit: number; cursor?: string; json?: boolean }) => {
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).operatorV2Logs(serviceId, options), Boolean(options.json));
    });
  operator.command("forms").argument("<service-id>").argument("<kind>", "config, setup, action, update or removal")
    .option("--json", "print JSON").description("Read a typed operator form without submitting it.")
    .action(async (serviceId: string, kind: string, options: { json?: boolean }) => {
      if (!["config", "setup", "action", "update", "removal"].includes(kind)) throw new CliError("invalid_operator_selection", "Form kind must be config, setup, action, update or removal.");
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).operatorV2Form(serviceId, kind as import("./operator-read-contract.js").OperatorFormKind), Boolean(options.json));
    });
  operator.command("graph").option("--limit <groups>", "at most 10 graph groups", readLimit, 10)
    .option("--cursor <cursor>", "opaque continuation cursor").option("--json", "print JSON")
    .description("Read bounded dependency graph groups.")
    .action(async (options: { limit: number; cursor?: string; json?: boolean }) => {
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).operatorV2Graph(options), Boolean(options.json));
    });
  operator.command("stack-runtime").argument("[service-ids...]", "at most 25 distinct service IDs")
    .option("--json", "print JSON").description("Read workspace runtime and selected-service observations.")
    .action(async (serviceIds: string[], options: { json?: boolean }) => {
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).operatorV2StackRuntime(serviceIds), Boolean(options.json));
    });
  operator.command("health-samples").argument("<service-ids...>", "1 to 25 distinct service IDs")
    .option("--json", "print JSON").description("Read the retained 15-minute HTTP check observations.")
    .action(async (serviceIds: string[], options: { json?: boolean }) => {
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).operatorV2HealthSamples(serviceIds), Boolean(options.json));
    });
  for (const kind of ["inbox", "queue", "audit"] as const) {
    const command = operator.command(kind).option("--service <id>", "select one service")
      .option("--filter <filter>", kind === "inbox" ? "all, unread, updates, system, workflow, service, errors or hidden" : kind === "queue" ? "all, open, acknowledged or deferred" : "all, success, failure, denied or skipped", kind === "queue" ? "open" : "all")
      .option("--limit <rows>", "at most 25 rows", readLimit, 25).option("--cursor <cursor>", "opaque continuation cursor")
      .option("--json", "print JSON").description(`Read a bounded operator ${kind} metadata page.`);
    if (kind === "audit") command.option("--action <name>", "select an exact audit action");
    command.action(async (options: { service?: string; filter: string; limit: number; cursor?: string; action?: string; json?: boolean }) => {
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      const core = await client(coreUrl, connection);
      const selection = { ...options, serviceId: options.service };
      const page = kind === "inbox" ? await core.operatorV2Inbox(selection) : kind === "queue" ? await core.operatorV2Queue(selection) : await core.operatorV2Audit(selection);
      print(page, Boolean(options.json));
    });
  }
  operator.command("preview").argument("<service-id>").argument("<action-id>")
    .option("--definition-revision <revision>", "definition revision override")
    .option("--expected-revision <revision>", "expected revision override")
    .option("--json", "print JSON")
    .description("Ask Core to preview an operator/v2 lifecycle action.")
    .action(async (serviceId: string, actionId: string, options: { definitionRevision?: string; expectedRevision?: string; json?: boolean }) => {
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      const core = await client(coreUrl, connection);
      const availability = await core.operatorV2LifecycleAvailability(serviceId) as { definitionRevision?: unknown };
      if (typeof availability.definitionRevision !== "string") throw new CliError("action_unavailable", "Core did not return a bound definition revision.");
      const definitionRevision = options.definitionRevision ?? availability.definitionRevision;
      const expectedRevision = options.expectedRevision ?? availability.definitionRevision;
      print(await core.operatorV2Preview(serviceId, {
        actionId,
        definitionRevision,
        expectedRevision,
        input: {},
      }), Boolean(options.json));
    });
  operator.command("execute").argument("<service-id>")
    .requiredOption("--plan-id <id>", "server-issued plan id")
    .requiredOption("--idempotency-key <key>", "opaque idempotency key")
    .requiredOption("--confirmation-id <id>", "server-issued confirmation id")
    .requiredOption("--confirmation-response <phrase>", "server-issued confirmation phrase")
    .requiredOption("--expected-revision <revision>", "expected revision")
    .option("--confirm", "confirm this mutation")
    .option("--auto-approve", "approve the service with Core trust auto-approval before executing")
    .option("--wait", "wait for terminal operation readback")
    .option("--timeout <seconds>", "maximum wait in seconds, requires --wait")
    .option("--json", "print JSON")
    .description("Execute an operator/v2 lifecycle action.")
    .action(async (serviceId: string, options: { planId: string; idempotencyKey: string; confirmationId: string; confirmationResponse: string; expectedRevision: string; confirm?: boolean; autoApprove?: boolean; wait?: boolean; timeout?: string; json?: boolean }) => {
      requireConfirmation(options);
      const seconds = operatorWaitSeconds(options.wait, options.timeout);
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      const core = await client(coreUrl, connection);
      if (options.autoApprove) await core.trustApprove(serviceId, true);
      const accepted = await core.operatorV2Execute(serviceId, {
        planId: options.planId,
        idempotencyKey: options.idempotencyKey,
        confirmationId: options.confirmationId,
        confirmationResponse: options.confirmationResponse,
        expectedRevision: options.expectedRevision,
      });
      await printOperatorExecution(core, accepted, seconds, Boolean(options.json));
    });
  operator.command("run").argument("<service-id>").argument("<action-id>")
    .option("--confirm", "confirm this mutation")
    .option("--auto-approve", "approve the service with Core trust auto-approval before executing")
    .option("--wait", "wait for terminal operation readback")
    .option("--timeout <seconds>", "maximum wait in seconds, requires --wait")
    .option("--json", "print JSON")
    .description("Preview and execute a confirmed operator/v2 action without prompting.")
    .action(async (serviceId: string, actionId: string, options: { confirm?: boolean; autoApprove?: boolean; wait?: boolean; timeout?: string; json?: boolean }) => {
      requireConfirmation(options);
      const seconds = operatorWaitSeconds(options.wait, options.timeout);
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      const core = await client(coreUrl, connection);
      const accepted = await runConfirmedOperatorAction(core, serviceId, actionId, (target, action) => {
        process.stderr.write(`Core confirmation authorized for ${action} on ${target}.\n`);
      }, Boolean(options.autoApprove));
      await printOperatorExecution(core, accepted, seconds, Boolean(options.json));
    });
  operator.command("operation").argument("<operation-id>").option("--json", "print JSON").description("Read an operator/v2 durable operation.").action(async (operationId: string, options: { json?: boolean }) => {
    const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
    print(await (await client(coreUrl, connection)).operatorV2Operation(operationId), Boolean(options.json));
  });
  operator.command("cancel").argument("<operation-id>").option("--confirm", "confirm this mutation").option("--json", "print JSON").description("Request cancellation of an operator/v2 durable operation.").action(async (operationId: string, options: { confirm?: boolean; json?: boolean }) => {
    requireConfirmation(options);
    const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
    print(await (await client(coreUrl, connection)).operatorV2Cancel(operationId), Boolean(options.json));
  });

  const service = program.command("service").description("Scaffold and manage services.");
  service.command("template")
    .description("Inspect the template-contract gate without writing a project.")
    .option("--json", "print JSON")
    .action((options: { json?: boolean }) => {
      print(previewServiceScaffold({ id: "template-preview", directory: "service-template-preview", dryRun: true }), Boolean(options.json));
    });
  service.command("list").description("List services through operator/v2.").option("--json", "print JSON").action(async (options: { json?: boolean }) => {
    const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
    print(await (await client(coreUrl, connection)).operatorV2Services(), Boolean(options.json));
  });
  service.command("remove").argument("<service-id>", "stopped service to remove")
    .option("--confirm", "confirm this destructive removal")
    .option("--timeout <seconds>", "maximum operation wait in seconds, 1-600 (default 60)")
    .option("--json", "print JSON")
    .description("Remove a stopped service through the Core v2 retain-data contract.")
    .action(async (serviceId: string, options: { confirm?: boolean; timeout?: string; json?: boolean }) => {
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      const core = await client(coreUrl, connection);
      const form = await core.operatorV2Form(serviceId, "removal") as OperatorRemovalForm;
      if (!form.availability.available || !form.expectedRevision) {
        const reason = form.availability.reasonCode ?? "source_unavailable";
        if (options.json) print(form, true);
        throw new CliError("service_removal_unavailable", `Service removal is unavailable: ${reason}.`);
      }
      requireConfirmation(options);
      const seconds = operatorWaitSeconds(true, options.timeout) ?? 60;
      const { accepted, preview } = await runServiceRemoval(core, form, (value) => {
        if (options.json) return;
        const removed = form.categories.filter(row => row.disposition === "eligible_remove").map(row => row.code);
        const retained = form.categories.filter(row => row.disposition === "retain").map(row => row.code);
        output.write(`Removal preview for ${form.serviceId}:\n`);
        output.write(`  removed: ${removed.join(", ") || "none"}\n`);
        output.write(`  retained: ${retained.join(", ") || "none"}\n`);
        output.write(`  effects: ${value.effects.join(", ")}\n`);
      });
      const result = await waitForOperatorExecution(accepted, (id, signal) => core.operatorV2Operation(id, signal), seconds);
      if (options.json) {
        print({ serviceId: form.serviceId, categories: form.categories, preview, operation: result.operation }, true);
      } else {
        print(result, false);
      }
      if (result.operation.outcome !== "succeeded" && result.operation.outcome !== "skipped") {
        throw new CliError("operation_unsuccessful", `Core operation ended with ${result.operation.outcome}.`);
      }
    });
  service.command("init").argument("<service-id>", "lowercase service id").option("--directory <path>", "new package directory").option("--name <name>", "display name").option("--template-root <path>", "already-acquired accepted template bundle").option("--dry-run", "validate and list files without creating them").option("--json", "print JSON").description("Create from an accepted immutable service template.").action(async (serviceId: string, options: { directory?: string; name?: string; templateRoot?: string; dryRun?: boolean; json?: boolean }) => {
    const input = { id: serviceId, directory: options.directory ?? `lasso-${serviceId}`, name: options.name, templateRoot: options.templateRoot, dryRun: options.dryRun };
    const result = options.templateRoot ? await createServiceScaffold(input) : options.dryRun ? previewServiceScaffold(input) : await createServiceScaffold(input);
    print(result, Boolean(options.json));
  });
  service.command("register")
    .requiredOption("--repo <owner/repository>", "allowlisted release repository")
    .requiredOption("--tag <tag>", "allowlisted release tag")
    .requiredOption("--expected-commit <sha>", "full release commit SHA")
    .requiredOption("--expected-manifest-sha256 <sha256>", "canonical manifest SHA-256")
    .requiredOption("--idempotency-key <key>", "caller-supplied retry key")
    .option("--confirm", "confirm this registration")
    .option("--auto-approve", "include auto-approval in the registration request")
    .option("--json", "print JSON")
    .description("Register an allowlisted released service through Core.")
    .action(async (options: { repo: string; tag: string; expectedCommit: string; expectedManifestSha256: string; idempotencyKey: string; confirm?: boolean; autoApprove?: boolean; json?: boolean }) => {
      requireConfirmation(options);
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).registerReleasedService({
        repo: options.repo,
        tag: options.tag,
        expectedCommit: options.expectedCommit,
        expectedManifestSha256: options.expectedManifestSha256,
        idempotencyKey: options.idempotencyKey,
        confirm: true,
        ...(options.autoApprove ? { autoApprove: true } : {}),
      }), Boolean(options.json));
    });
  service.command("operation")
    .argument("<operation-id>", "service registration operation id")
    .option("--json", "print JSON")
    .description("Read an actor-scoped released-service registration operation.")
    .action(async (operationId: string, options: { json?: boolean }) => {
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).releasedServiceOperation(operationId), Boolean(options.json));
    });
  const trust = program.command("trust").description("Inspect and manage Core service trust and certificates.");
  trust.command("certificates")
    .option("--json", "print JSON")
    .description("List Core certificates and expiry status.")
    .action(async (options: { json?: boolean }) => {
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).trustCertificates(), Boolean(options.json));
    });
  trust.command("services")
    .option("--json", "print JSON")
    .description("List per-service trust approval and certificate expiry status.")
    .action(async (options: { json?: boolean }) => {
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).trustServices(), Boolean(options.json));
    });
  trust.command("approve").argument("<service-id>")
    .option("--auto-approve", "record auto-approval as the approval method")
    .option("--confirm", "confirm this mutation")
    .option("--json", "print JSON")
    .description("Approve a service in Core trust.")
    .action(async (serviceId: string, options: { autoApprove?: boolean; confirm?: boolean; json?: boolean }) => {
      requireConfirmation(options);
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).trustApprove(serviceId, Boolean(options.autoApprove)), Boolean(options.json));
    });
  trust.command("revoke").argument("<publisher-id>")
    .option("--confirm", "confirm this mutation")
    .option("--json", "print JSON")
    .description("Revoke a publisher in Core trust.")
    .action(async (publisherId: string, options: { confirm?: boolean; json?: boolean }) => {
      requireConfirmation(options);
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).trustRevoke(publisherId), Boolean(options.json));
    });
  trust.command("insecure").argument("<service-id>")
    .option("--execution <state>", "on or off")
    .option("--updates <state>", "on or off")
    .requiredOption("--reason <text>", "reason for the insecure trust override")
    .option("--confirm", "confirm this mutation")
    .option("--json", "print JSON")
    .description("Set service insecure execution or update trust overrides.")
    .action(async (serviceId: string, options: { execution?: string; updates?: string; reason: string; confirm?: boolean; json?: boolean }) => {
      requireConfirmation(options);
      const execution = onOff(options.execution, "--execution");
      const updates = onOff(options.updates, "--updates");
      const { coreUrl, connection } = program.opts<{ coreUrl?: string; connection?: string }>();
      print(await (await client(coreUrl, connection)).trustInsecure(serviceId, { execution, updates, reason: options.reason }), Boolean(options.json));
    });
  return program;
}

export async function run(argv = process.argv): Promise<void> {
  await createProgram().parseAsync(argv);
}

// npm may invoke the bin through its POSIX `service-lassoctl` symlink, while
// Windows invokes the underlying `index.js`. The SEA entry imports this module
// through `sea-entry`, so neither form matches the native executable itself.
if (!isSea() && process.argv[1] && ["index.js", "service-lassoctl"].includes(basename(process.argv[1]))) {
  run().catch((error) => {
    const safe = asCliError(error);
    output.error(`Error [${safe.code}]: ${safe.message}\n`);
    if (safe.hint) output.error(`Hint: ${safe.hint}\n`);
    process.exitCode = 1;
  });
}
