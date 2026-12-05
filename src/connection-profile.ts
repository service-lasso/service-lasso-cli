import { open } from "node:fs/promises";
import { CliError } from "./errors.js";
import type { CoreClientOptions } from "./core-client.js";

export type ProfileAuthMode = "local-admin" | "oauth-bearer";
export interface SharedProfileOptions { connections?: string; profile?: string; tokenEnv?: string; coreUrl?: string; connection?: string }
interface Profile { url?: string; tokenEnv?: string; authMode?: ProfileAuthMode; scopes?: string[] }
const first = (...values: Array<string | undefined>): string | undefined => values.map(value => value?.trim()).find(Boolean);
function invalid(): never { throw new CliError("invalid_connection_profile", "Shared connection profile configuration is invalid."); }
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const closed = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
const loopback = (hostname: string) => hostname === "localhost" || hostname === "[::1]"
  || /^127(?:\.\d{1,3}){3}$/.test(hostname)
  // WHATWG URL canonicalizes IPv4-mapped IPv6 to these final two hex words.
  || /^\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(hostname);

export function admitProfileUrl(value: string, mode: ProfileAuthMode, scopes: readonly string[]): string {
  let url: URL;
  try { url = new URL(value); } catch { return invalid(); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) invalid();
  if (mode !== "local-admin" && mode !== "oauth-bearer") invalid();
  if (!loopback(url.hostname) && (url.protocol !== "https:" || mode !== "oauth-bearer" || !scopes.includes("service-lasso:read"))) {
    throw new CliError("remote_profile_admission", "Remote shared profiles require HTTPS, explicit oauth-bearer mode and service-lasso:read scope.");
  }
  return url.href.replace(/\/+$/, "");
}

// Match the TUI's bounded, duplicate-free JSON admission before interpreting metadata.
function parseProfile(raw: string): unknown {
  const parsed: unknown = JSON.parse(raw);
  const tokens = raw.match(/"(?:\\.|[^"\\])*"|[{}\[\]:,]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g) ?? [];
  let position = 0;
  const walk = (depth: number): void => {
    if (depth > 16) invalid();
    const token = tokens[position++];
    if (token === "{" || token === "[") {
      const end = token === "{" ? "}" : "]", keys = new Set<string>();
      let count = 0;
      while (tokens[position] !== end) {
        if (++count > 1024) invalid();
        if (token === "{") {
          const key = JSON.parse(tokens[position++]);
          if (typeof key !== "string" || Buffer.byteLength(key) > 128 || keys.has(key)) invalid();
          keys.add(key); position++;
        }
        walk(depth + 1);
        if (tokens[position] === ",") position++;
      }
      position++;
    } else if (token?.startsWith('"') && Buffer.byteLength(JSON.parse(token)) > 4096) invalid();
  };
  walk(0);
  return parsed;
}

export async function resolveSharedProfile(options: SharedProfileOptions, env: NodeJS.ProcessEnv = process.env): Promise<CoreClientOptions | undefined> {
  const file = first(options.connections, env.SERVICE_LASSO_CONNECTIONS_CONFIG);
  const selected = first(options.profile, env.SERVICE_LASSO_API_PROFILE);
  if (!file && !selected && !options.tokenEnv) return undefined;
  if (options.connection) throw new CliError("conflicting_connection_options", "Choose either a shared profile or a saved CLI connection.");
  if (!file) invalid();
  let document: unknown;
  try {
    const handle = await open(file!, "r");
    try {
      const bytes = Buffer.alloc(1024 * 1024 + 1);
      let length = 0;
      while (length < bytes.length) {
        const result = await handle.read(bytes, length, bytes.length - length, null);
        if (!result.bytesRead) break;
        length += result.bytesRead;
      }
      if (!length || length > 1024 * 1024) invalid();
      document = parseProfile(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, length)));
    } finally { await handle.close(); }
  } catch { return invalid(); }
  if (!record(document) || !closed(document, ["defaultProfile", "profiles"]) || !record(document.profiles)) invalid();
  if (document.defaultProfile !== undefined && typeof document.defaultProfile !== "string") invalid();
  const entries = Object.entries(document.profiles as Record<string, unknown>);
  if (!entries.length || entries.length > 32) invalid();
  for (const [name, candidate] of entries) {
    if (!/^[A-Za-z0-9_.:-]{1,80}$/.test(name) || !record(candidate) || !closed(candidate, ["url", "tokenEnv", "authMode", "scopes"])) invalid();
    for (const key of ["url", "tokenEnv", "authMode"]) if (candidate[key] !== undefined && typeof candidate[key] !== "string") invalid();
    if (Buffer.byteLength((candidate.tokenEnv as string | undefined) ?? "") > 128 || (candidate.scopes !== undefined && (!Array.isArray(candidate.scopes) || candidate.scopes.length > 16 || !candidate.scopes.every(scope => typeof scope === "string")))) invalid();
    const profile = candidate as Profile;
    if (profile.url) admitProfileUrl(profile.url, profile.authMode || "local-admin", profile.scopes ?? []);
  }
  const defaultProfile = first(document.defaultProfile as string);
  const name = selected ?? defaultProfile ?? "default";
  if ((selected || defaultProfile) && !Object.hasOwn(document.profiles, name)) invalid();
  const profile = (Object.hasOwn(document.profiles, name) ? document.profiles[name] : {}) as Profile;
  const mode = profile.authMode || "local-admin";
  const baseUrl = admitProfileUrl(first(options.coreUrl, env.SERVICE_LASSO_API_URL, profile.url) ?? "http://127.0.0.1:17883", mode, profile.scopes ?? []);
  const tokenEnv = first(options.tokenEnv, env.SERVICE_LASSO_API_TOKEN_ENV, profile.tokenEnv) ?? "SERVICE_LASSO_API_TOKEN";
  if (!tokenEnv || Buffer.byteLength(tokenEnv) > 128 || /[\0=]/.test(tokenEnv)) invalid();
  const token = env[tokenEnv];
  if (typeof token !== "string" || !token || /\s/.test(token)) throw new CliError("invalid_profile_token", "The shared profile requires a valid credential in its named environment variable.");
  return { baseUrl, token, authMode: mode, scopes: profile.scopes ?? [] };
}
