// Offline tests for redirect-checker core logic. No network access required —
// we exercise the pure chain-analysis, canonical-comparison and validation
// helpers on fixed inputs.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  normalizeUrl,
  extractCanonical,
  analyzeChain,
  compareCanonical,
  validateUrl,
} from "./index.js";

test("normalizeUrl adds https:// when scheme missing", () => {
  assert.equal(normalizeUrl("example.com"), "https://example.com");
  assert.equal(normalizeUrl("  example.com  "), "https://example.com");
  assert.equal(normalizeUrl("http://example.com"), "http://example.com");
  assert.equal(normalizeUrl("HTTPS://x.com"), "HTTPS://x.com");
  assert.equal(normalizeUrl(""), "");
  assert.equal(normalizeUrl(null), "");
});

test("validateUrl accepts good URLs and rejects bad ones", () => {
  assert.equal(validateUrl("example.com"), "https://example.com");
  assert.throws(() => validateUrl(""), /URL required/);
  assert.throws(() => validateUrl("localhost"), /valid URL/);
});

test("extractCanonical pulls first rel=canonical href", () => {
  const html = `<head><link rel="stylesheet" href="/a.css">
    <link rel="canonical" href="https://example.com/page"></head>`;
  assert.equal(extractCanonical(html), "https://example.com/page");
  assert.equal(extractCanonical("<html>no link here</html>"), null);
  assert.equal(extractCanonical(""), null);
  assert.equal(extractCanonical(null), null);
});

test("extractCanonical handles single quotes and reordered attrs", () => {
  const html = `<link href='https://x.com/y' rel='canonical'>`;
  assert.equal(extractCanonical(html), "https://x.com/y");
});

test("analyzeChain: clean single 200 has no issues, ideal recommendation", () => {
  const chain = [{ url: "https://example.com/", statusCode: 200 }];
  const { issues, recommendations, redirectCount, hasMixedHttp } = analyzeChain(chain, {
    input: "https://example.com/",
  });
  assert.equal(redirectCount, 0);
  assert.equal(hasMixedHttp, false);
  assert.equal(issues.length, 0);
  assert.ok(recommendations.some((r) => /Single-hop/.test(r)));
  assert.ok(recommendations.some((r) => /HTTPS-only/.test(r)));
});

test("analyzeChain: loop flagged as error", () => {
  const chain = [
    { url: "https://a.com/", statusCode: 301 },
    { url: "https://b.com/", statusCode: 301 },
  ];
  const { issues } = analyzeChain(chain, { input: "https://a.com/", hasLoop: true });
  assert.ok(issues.some((i) => i.severity === "error" && /loop/i.test(i.message)));
});

test("analyzeChain: 3+ hop chain flagged as too long (error)", () => {
  const chain = [
    { url: "https://a.com/", statusCode: 301 },
    { url: "https://b.com/", statusCode: 301 },
    { url: "https://c.com/", statusCode: 301 },
    { url: "https://d.com/", statusCode: 200 },
  ];
  const { issues, redirectCount } = analyzeChain(chain, { input: "https://a.com/" });
  assert.equal(redirectCount, 3);
  assert.ok(issues.some((i) => i.severity === "error" && /too long/.test(i.message)));
});

test("analyzeChain: 2-hop chain flagged as warning", () => {
  const chain = [
    { url: "https://a.com/", statusCode: 301 },
    { url: "https://b.com/", statusCode: 301 },
    { url: "https://c.com/", statusCode: 200 },
  ];
  const { issues } = analyzeChain(chain, { input: "https://a.com/" });
  assert.ok(issues.some((i) => i.severity === "warning" && /2-hop/.test(i.message)));
});

test("analyzeChain: mixed HTTP/HTTPS flagged as error", () => {
  const chain = [
    { url: "http://example.com/", statusCode: 301 },
    { url: "https://example.com/", statusCode: 200 },
  ];
  const { issues, hasMixedHttp } = analyzeChain(chain, { input: "http://example.com/" });
  assert.equal(hasMixedHttp, true);
  assert.ok(issues.some((i) => i.severity === "error" && /HTTP and HTTPS/.test(i.message)));
});

test("analyzeChain: temporary (302/307) redirect flagged as warning", () => {
  const chain = [
    { url: "https://a.com/", statusCode: 302 },
    { url: "https://b.com/", statusCode: 200 },
  ];
  const { issues } = analyzeChain(chain, { input: "https://a.com/" });
  assert.ok(issues.some((i) => i.severity === "warning" && /Temporary/.test(i.message)));
});

test("analyzeChain: single 301 gives acceptable recommendation", () => {
  const chain = [
    { url: "https://a.com/", statusCode: 301 },
    { url: "https://b.com/", statusCode: 200 },
  ];
  const { recommendations, redirectCount } = analyzeChain(chain, { input: "https://a.com/" });
  assert.equal(redirectCount, 1);
  assert.ok(recommendations.some((r) => /One redirect is acceptable/.test(r)));
});

test("compareCanonical: aligned ignoring trailing slash and fragment", () => {
  const { canonical, aligned } = compareCanonical(
    "https://example.com/page/#top",
    "https://example.com/page"
  );
  assert.equal(canonical, "https://example.com/page/#top");
  assert.equal(aligned, true);
});

test("compareCanonical: mismatch detected", () => {
  const { aligned } = compareCanonical("https://example.com/other", "https://example.com/page");
  assert.equal(aligned, false);
});

test("compareCanonical: relative href resolved against final", () => {
  const { canonical, aligned } = compareCanonical("/page", "https://example.com/page");
  assert.equal(canonical, "https://example.com/page");
  assert.equal(aligned, true);
});

test("compareCanonical: no canonical returns nulls", () => {
  const { canonical, aligned } = compareCanonical(null, "https://example.com/");
  assert.equal(canonical, null);
  assert.equal(aligned, null);
});
