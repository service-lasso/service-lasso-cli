// Host prerequisites for tests that build native artifacts from source.
// These gates only skip, with a reason, on hosts that cannot run the test at
// all; they never weaken an assertion. CI installs Go (actions/setup-go) and
// runs on supported SEA targets, so under CI a missing Go is still a failure.
import { spawnSync } from "node:child_process";

// Mirrors currentTarget() in scripts/package-native.mjs.
export const SUPPORTED_NATIVE_SEA_TARGETS = new Set(["win32-x64", "linux-x64", "darwin-arm64"]);
const hostTarget = `${process.platform}-${process.arch}`;

export const goToolchainSkip = process.env.CI || spawnSync("go", ["version"], { encoding: "utf8" }).status === 0
  ? false
  : "Go toolchain not on PATH; the confined writer and native primary are built from source with go";

export const nativeSeaHostSkip = !SUPPORTED_NATIVE_SEA_TARGETS.has(hostTarget)
  ? `native SEA packaging does not support ${hostTarget} (supported: ${[...SUPPORTED_NATIVE_SEA_TARGETS].join(", ")})`
  : goToolchainSkip;
