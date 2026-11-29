#!/bin/sh
':' //; exec "$(command -v node || command -v bun)" "$0" "$@"
// ^ sh/JS polyglot: runs under node when present, else bun (bun-only machines
// that installed with `bun add -g`, where the postinstall was blocked).
// npm shim. postinstall downloads the native binary next to this file as
// bin/dev-browser-bin and, for global installs, re-points the global `dev-browser`
// symlink at the binary so Node is not on the hot path. This shim is the
// fallback: it runs the binary, downloads it first if the install step was
// skipped (bun / pnpm / --ignore-scripts / offline at install time), or runs
// the TypeScript entry with bun in a git checkout.
"use strict";
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const dl = require("../scripts/download-binary.cjs");

const args = process.argv.slice(2);

function runBinary() {
  const bin = dl.binPath;
  const r = spawnSync(bin, args, { stdio: "inherit" });
  if (r.status === null) {
    // Could not run (musl vs glibc, CPU without AVX2, noexec mount, truncated download) or died by signal.
    const why = r.error ? r.error.message : r.signal ? `killed by ${r.signal}` : "unknown error";
    console.error(`dev-browser: could not run the prebuilt binary ${bin}: ${why}`);
    if (r.signal === "SIGILL" && process.platform === "linux" && process.arch === "x64") {
      // The default linux-x64 build needs AVX2 and BMI2; postinstall picks the baseline build on CPUs
      // without them. Bun's crash handler also ends in SIGILL, so read the CPU flags before blaming them.
      const tooOld = dl.cpuWarning();
      const flags = dl.cpuFlags(dl.readCpuinfo({}));
      if (tooOld) console.error(`dev-browser: ${tooOld}.`);
      else if (!flags || !(flags.has("avx2") && flags.has("bmi2"))) {
        // CPU lacks AVX2/BMI2 (or its flags are unknown): the installed binary may be the default build.
        console.error(
          "dev-browser: SIGILL can mean this binary uses CPU instructions this machine lacks. To download the\n" +
            "  baseline build (no AVX2/BMI2), run `DEV_BROWSER_BASELINE=1 npm rebuild -g dev-browser` (drop -g for a project install).",
        );
      } else {
        console.error("dev-browser: this CPU has AVX2 and BMI2, so this SIGILL is more likely a crash than a CPU mismatch.");
      }
    }
    console.error(
      "dev-browser: hints: check `file " + bin + "` matches this OS/CPU (glibc x64/arm64 and macOS builds only, plus linux-x64-baseline; no musl yet);\n" +
        "  if the download was truncated, delete it and rerun `dev-browser` (it re-downloads) or `npm rebuild -g dev-browser`;\n" +
        "  on a noexec mount or unsupported CPU: git clone https://github.com/" + dl.REPO + " && bun run build" +
        (fs.existsSync(dl.devEntry) ? "\n  (dev checkout: remove " + bin + " and the shim runs " + dl.devEntry + " with bun)." : "."),
    );
    process.exit(1);
  }
  process.exit(r.status);
}

function runDev() {
  const main = dl.devEntry;
  const r = spawnSync("bun", [main, ...args], { stdio: "inherit" });
  if (r.error && r.error.code === "ENOENT") {
    console.error(`dev-browser: no binary at ${dl.binPath} and bun not found to run ${main}. Install bun or run \`bun run build\`.`);
    process.exit(1);
  }
  if (r.status === null) {
    console.error(`dev-browser: bun failed to run ${main}: ${r.error ? r.error.message : r.signal ? `killed by ${r.signal}` : "unknown error"}`);
    process.exit(1);
  }
  process.exit(r.status);
}

if (fs.existsSync(dl.binPath)) runBinary();
else if (fs.existsSync(dl.devEntry)) runDev();
else if (process.env.DEV_BROWSER_SKIP_DOWNLOAD) {
  console.error(`dev-browser: native binary missing at ${dl.binPath} and DEV_BROWSER_SKIP_DOWNLOAD is set, so it will not be downloaded.`);
  console.error(dl.manualHint());
  process.exit(1);
} else {
  // Self-heal: the install script did not run (or failed). Fetch the binary now, then run it.
  const plat = dl.platformAsset();
  if (plat.error) {
    console.error(`dev-browser: ${plat.error}.`);
    process.exit(1);
  }
  console.error(`dev-browser: downloading binary v${dl.VERSION}...`);
  dl.downloadBinary()
    .then(() => runBinary())
    .catch((err) => {
      console.error(`dev-browser: could not download the binary (${err.message}).`);
      console.error("dev-browser: the binary is fetched on first run; if you are offline, retry when connected, or:");
      console.error(dl.manualHint());
      process.exit(1);
    });
}
