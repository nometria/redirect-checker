#!/usr/bin/env node
// redirect-checker CLI — trace one or more URLs through their redirect chains.
//
//   redirect-checker <url...> [--json]
//
// Examples:
//   redirect-checker example.com
//   redirect-checker http://example.com https://google.com
//   redirect-checker example.com --json

import { checkRedirects, checkRedirectsBulk } from "./index.js";

const C = {
  reset: "\x1b[0m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
};

function usage() {
  process.stdout.write(
    "redirect-checker — follow a URL's redirect chain hop by hop\n\n" +
      "Usage:\n" +
      "  redirect-checker <url...> [--json]\n\n" +
      "Options:\n" +
      "  --json     Output machine-readable JSON\n" +
      "  -h, --help Show this help\n\n" +
      "Examples:\n" +
      "  redirect-checker example.com\n" +
      "  redirect-checker http://example.com https://github.com --json\n"
  );
}

function statusColor(code) {
  if (code === 0) return C.red;
  if (code >= 200 && code < 300) return C.green;
  if (code >= 300 && code < 400) return C.cyan;
  return C.red;
}

function sevColor(sev) {
  return sev === "error" ? C.red : sev === "warning" ? C.yellow : C.gray;
}

function printResult(r) {
  const out = process.stdout;
  if (r.error) {
    out.write(`\n${C.bold}${r.input}${C.reset}\n  ${C.red}Error: ${r.error}${C.reset}\n`);
    return;
  }

  out.write(`\n${C.bold}${r.input}${C.reset}\n`);

  r.chain.forEach((hop, i) => {
    const arrow = i === 0 ? " " : "↳";
    const code = hop.statusCode === 0 ? "ERR" : String(hop.statusCode);
    out.write(
      `  ${C.gray}${arrow}${C.reset} ${statusColor(hop.statusCode)}${code}${C.reset} ` +
        `${hop.url} ${C.dim}(${hop.latencyMs}ms)${C.reset}\n`
    );
  });

  out.write(
    `\n  Final: ${statusColor(r.finalStatus)}${r.finalStatus || "ERR"}${C.reset} ${r.finalUrl}\n` +
      `  Hops: ${r.hopCount}  ·  Total: ${r.totalLatencyMs}ms\n`
  );

  if (r.finalCanonical) {
    const mark = r.canonicalAlignedWithFinal ? `${C.green}✓${C.reset}` : `${C.yellow}≠${C.reset}`;
    out.write(`  Canonical: ${mark} ${r.finalCanonical}\n`);
  }

  if (r.issues.length) {
    out.write(`\n  ${C.bold}Issues:${C.reset}\n`);
    for (const iss of r.issues) {
      out.write(`    ${sevColor(iss.severity)}● ${iss.severity}${C.reset} ${iss.message}\n`);
      if (iss.fix) out.write(`      ${C.dim}${iss.fix}${C.reset}\n`);
    }
  } else {
    out.write(`\n  ${C.green}No issues found.${C.reset}\n`);
  }

  if (r.recommendations.length) {
    out.write(`\n  ${C.bold}Notes:${C.reset}\n`);
    for (const rec of r.recommendations) out.write(`    ${C.gray}·${C.reset} ${rec}\n`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("-h") || argv.includes("--help")) {
    usage();
    return;
  }

  const json = argv.includes("--json");
  const urls = argv.filter((a) => !a.startsWith("-"));

  if (!urls.length) {
    usage();
    process.exitCode = 1;
    return;
  }

  try {
    if (urls.length === 1) {
      const result = await checkRedirects(urls[0]);
      if (json) {
        process.stdout.write(JSON.stringify(result, null, 2) + "\n");
      } else {
        printResult(result);
        process.stdout.write("\n");
      }
    } else {
      const { requested, results } = await checkRedirectsBulk(urls);
      if (json) {
        process.stdout.write(JSON.stringify({ requested, results }, null, 2) + "\n");
      } else {
        for (const r of results) printResult(r);
        process.stdout.write("\n");
      }
    }
  } catch (e) {
    process.stderr.write(`${C.red}Error: ${e?.message || e}${C.reset}\n`);
    process.exitCode = 1;
  }
}

main();
