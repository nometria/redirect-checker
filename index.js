// redirect-checker: follow a URL through its redirect chain (301/302/307/308)
// hop by hop WITHOUT auto-following, capturing each hop's status, latency and
// the final resolved URL. Detects redirect loops, HTTP->HTTPS mixing, overly
// long chains and (optionally) checks the final page's <link rel="canonical">
// against the resolved URL.
//
// Pure Node ESM, built-ins only (global fetch). No framework, no dependencies.

const DEFAULT_HOP_TIMEOUT_MS = 8000;
const DEFAULT_MAX_HOPS = 10;
const DEFAULT_USER_AGENT = "Mozilla/5.0 (compatible; redirect-checker/0.1.0)";

// Add https:// if the input has no scheme; trim surrounding whitespace.
export function normalizeUrl(input) {
  let url = (input || "").trim();
  if (!url) return "";
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  return url;
}

async function fetchNoFollow(url, { timeoutMs, userAgent }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, {
      redirect: "manual",
      signal: ctrl.signal,
      headers: { "User-Agent": userAgent },
    });
  } finally {
    clearTimeout(timer);
  }
}

// Extract the first <link rel="canonical"> href from HTML without a DOM parser.
export function extractCanonical(html) {
  if (!html) return null;
  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of linkTags) {
    if (/rel\s*=\s*["']?\s*canonical\s*["']?/i.test(tag)) {
      const m = tag.match(/href\s*=\s*["']([^"']+)["']/i);
      if (m) return m[1].trim();
    }
  }
  return null;
}

// Analyze a completed hop chain for SEO/redirect issues. Pure function — no I/O.
// Exposed so callers (and tests) can reason about chains offline.
export function analyzeChain(chain, { input, hasLoop = false } = {}) {
  const issues = [];
  const redirectCount = chain.filter((h) => h.statusCode >= 300 && h.statusCode < 400).length;
  const hasMixedHttp =
    chain.some((h) => h.url.startsWith("http://")) &&
    chain.some((h) => h.url.startsWith("https://"));

  if (hasLoop) {
    issues.push({
      severity: "error",
      message: "Redirect loop detected!",
      fix: "Two or more URLs redirect to each other — Google will not index any of them.",
    });
  }
  if (redirectCount >= 3) {
    issues.push({
      severity: "error",
      message: `${redirectCount}-hop redirect chain is too long`,
      fix: "Update redirects to point directly to the final URL. Each extra hop loses PageRank.",
    });
  } else if (redirectCount === 2) {
    issues.push({
      severity: "warning",
      message: "2-hop redirect chain",
      fix: "Reduce to a single redirect where possible.",
    });
  }
  if (hasMixedHttp) {
    issues.push({
      severity: "error",
      message: "Chain mixes HTTP and HTTPS URLs",
      fix: "Ensure all URLs redirect to HTTPS in one step.",
    });
  }
  if (chain.some((h) => h.statusCode === 302 || h.statusCode === 307)) {
    issues.push({
      severity: "warning",
      message: "Temporary (302/307) redirect found",
      fix: "Use 301 (permanent) redirects to pass SEO value. Temporary redirects do not transfer PageRank.",
    });
  }

  const recommendations = [];
  if (redirectCount === 0) recommendations.push("Single-hop response — ideal for preserving link equity.");
  if (redirectCount === 1) recommendations.push("One redirect is acceptable; ensure it is 301 if the move is permanent.");
  if (!hasMixedHttp && (input || "").startsWith("https://")) {
    recommendations.push("HTTPS-only chain — good for trust and ranking signals.");
  }

  return { issues, recommendations, redirectCount, hasMixedHttp };
}

// Compare a canonical URL against the resolved final URL (ignoring #fragment
// and a trailing slash). Returns { canonical, aligned } or null when no
// canonical was found. Pure function.
export function compareCanonical(finalCanonicalHref, resolvedFinal) {
  if (!finalCanonicalHref) return { canonical: null, aligned: null };
  let canonical;
  try {
    canonical = new URL(finalCanonicalHref, resolvedFinal).href;
  } catch {
    canonical = finalCanonicalHref;
  }
  const a = resolvedFinal.split("#")[0].replace(/\/$/, "");
  const b = canonical.split("#")[0].replace(/\/$/, "");
  return { canonical, aligned: a === b };
}

/**
 * Trace one URL through its redirect chain.
 *
 * @param {string} rawUrl               URL to trace (scheme optional).
 * @param {object} [opts]
 * @param {boolean} [opts.withCanonical=true]  Fetch final page and check canonical.
 * @param {number}  [opts.maxHops=10]          Max hops before bailing.
 * @param {number}  [opts.timeoutMs=8000]      Per-hop timeout.
 * @param {string}  [opts.userAgent]           User-Agent header.
 * @returns {Promise<object>} full result object
 */
export async function traceChain(rawUrl, opts = {}) {
  const {
    withCanonical = true,
    maxHops = DEFAULT_MAX_HOPS,
    timeoutMs = DEFAULT_HOP_TIMEOUT_MS,
    userAgent = DEFAULT_USER_AGENT,
  } = opts;

  const url = normalizeUrl(rawUrl);
  const chain = [];
  const visited = new Set();
  let currentUrl = url;
  const totalStart = Date.now();
  let hasLoop = false;

  while (chain.length < maxHops) {
    if (visited.has(currentUrl)) {
      hasLoop = true;
      break;
    }
    visited.add(currentUrl);
    const hopStart = Date.now();
    try {
      const res = await fetchNoFollow(currentUrl, { timeoutMs, userAgent });
      const loc = res.headers.get("location");
      chain.push({
        url: currentUrl,
        statusCode: res.status,
        latencyMs: Date.now() - hopStart,
        location: loc || null,
        server: res.headers.get("server") || null,
        cacheControl: res.headers.get("cache-control") || null,
      });
      if (res.status >= 300 && res.status < 400 && loc) {
        try {
          currentUrl = new URL(loc, currentUrl).href;
        } catch {
          break;
        }
      } else {
        break;
      }
    } catch {
      chain.push({
        url: currentUrl,
        statusCode: 0,
        latencyMs: Date.now() - hopStart,
        location: null,
        server: null,
        cacheControl: null,
      });
      break;
    }
  }

  const { issues, recommendations, redirectCount, hasMixedHttp } = analyzeChain(chain, {
    input: url,
    hasLoop,
  });

  const finalHop = chain[chain.length - 1];
  const resolvedFinal = finalHop?.url || url;

  let finalCanonical = null;
  let canonicalAlignedWithFinal = null;
  if (withCanonical && finalHop && finalHop.statusCode > 0 && finalHop.statusCode < 400) {
    try {
      const page = await fetchNoFollow(resolvedFinal, { timeoutMs, userAgent });
      const body = await page.text();
      const href = extractCanonical(body);
      const { canonical, aligned } = compareCanonical(href, resolvedFinal);
      finalCanonical = canonical;
      canonicalAlignedWithFinal = aligned;
      if (finalCanonical && aligned === false) {
        issues.push({
          severity: "warning",
          message: `Final page canonical (${finalCanonical}) differs from final URL (${resolvedFinal})`,
          fix: "Either 301 the URL to the canonical target or set canonical to the URL users (and Google) resolve to.",
        });
      }
    } catch {
      /* canonical fetch is best-effort */
    }
  }

  return {
    input: url,
    chain,
    finalUrl: resolvedFinal,
    finalStatus: finalHop?.statusCode || 0,
    totalLatencyMs: Date.now() - totalStart,
    hopCount: redirectCount,
    issues,
    hasMixedHttp,
    hasLoop,
    finalCanonical,
    canonicalAlignedWithFinal,
    recommendations,
  };
}

// Validate a single URL string the same way the CLI/single path does.
// Returns the normalized URL. Throws on invalid input.
export function validateUrl(raw) {
  const url = normalizeUrl(raw);
  if (!url) throw new Error("URL required");
  if (!/\.[a-z]{2,}/i.test(url)) throw new Error("Provide a valid URL");
  return url;
}

/**
 * Check a single URL's redirect chain.
 * @returns {Promise<object>} traceChain result
 */
export async function checkRedirects(rawUrl, opts = {}) {
  const url = validateUrl(rawUrl);
  return traceChain(url, { withCanonical: true, ...opts });
}

/**
 * Audit many URLs in one call. Accepts an array of URLs or a raw string
 * (newline/comma separated). No cap, no gating — every URL is traced.
 *
 * @param {string[]|string} input
 * @param {object} [opts]  passed through to traceChain
 * @returns {Promise<{requested:number, results:object[]}>}
 */
export async function checkRedirectsBulk(input, opts = {}) {
  let urls;
  if (Array.isArray(input)) {
    urls = input.map((u) => String(u).trim()).filter(Boolean);
  } else {
    urls = String(input || "")
      .split(/[\r\n,]+/)
      .map((u) => u.trim())
      .filter(Boolean);
  }
  if (!urls.length) throw new Error("Provide at least one URL to audit.");

  const results = [];
  for (const u of urls) {
    try {
      results.push(await traceChain(u, { withCanonical: true, ...opts }));
    } catch (e) {
      results.push({
        input: normalizeUrl(u),
        error: String(e?.message || e),
        chain: [],
        issues: [],
        recommendations: [],
      });
    }
  }
  return { requested: urls.length, results };
}

export default checkRedirects;
