# redirect-checker

Follow a URL's redirect chain hop by hop and detect loops and canonical issues.

`redirect-checker` traces a URL through its redirect chain (301/302/307/308)
**without** auto-following, showing each hop's status code, latency and the final
resolved URL. It flags redirect loops, HTTP→HTTPS mixing, overly long chains,
temporary redirects that leak SEO value, and mismatches between the final page's
`<link rel="canonical">` and the URL that actually resolves.

Zero dependencies. Pure Node ESM, built-ins only (uses the global `fetch`).

## Install

```sh
npm install redirect-checker
# or run the CLI without installing:
npx redirect-checker example.com
```

Requires Node.js >= 18.

## CLI usage

```sh
redirect-checker <url...> [--json]
```

```sh
# Single URL, pretty output
redirect-checker example.com

# Several URLs at once (bulk)
redirect-checker http://example.com https://github.com

# Machine-readable JSON
redirect-checker example.com --json
```

Sample output:

```
https://example.com
    200 https://example.com/ (142ms)

  Final: 200 https://example.com/
  Hops: 0  ·  Total: 142ms

  No issues found.

  Notes:
    · Single-hop response — ideal for preserving link equity.
    · HTTPS-only chain — good for trust and ranking signals.
```

## Programmatic usage

```js
import {
  checkRedirects,
  checkRedirectsBulk,
  traceChain,
  analyzeChain,
} from "redirect-checker";

// Single URL
const result = await checkRedirects("http://github.com");
console.log(result.finalUrl, result.hopCount, result.issues);

// Bulk — pass an array or a newline/comma separated string. No cap.
const { requested, results } = await checkRedirectsBulk([
  "example.com",
  "http://github.com",
]);

// Lower-level control
const detail = await traceChain("example.com", {
  withCanonical: true, // fetch final page + check canonical
  maxHops: 10,
  timeoutMs: 8000,
  userAgent: "my-bot/1.0",
});
```

### Result shape

```js
{
  input: "https://example.com",
  chain: [
    { url, statusCode, latencyMs, location, server, cacheControl }
  ],
  finalUrl: "https://example.com/",
  finalStatus: 200,
  totalLatencyMs: 142,
  hopCount: 0,                    // number of 3xx hops
  issues: [ { severity, message, fix } ],
  hasMixedHttp: false,
  hasLoop: false,
  finalCanonical: null,          // resolved canonical href or null
  canonicalAlignedWithFinal: null,
  recommendations: [ "..." ]
}
```

### Exports

| Export | Description |
| --- | --- |
| `checkRedirects(url, opts?)` | Validate + trace a single URL. |
| `checkRedirectsBulk(urls, opts?)` | Trace many URLs (array or delimited string). |
| `traceChain(url, opts?)` | Low-level single-URL trace. |
| `analyzeChain(chain, ctx?)` | Pure issue/recommendation analysis of a hop chain. |
| `compareCanonical(href, finalUrl)` | Compare a canonical href to the resolved URL. |
| `extractCanonical(html)` | Pull the first `rel="canonical"` href from HTML. |
| `normalizeUrl(input)` / `validateUrl(input)` | URL helpers. |

## Toolkit

Part of a small toolkit of standalone, dependency-free web/SEO utilities.
Each tool does one thing and works from the CLI or as a library.

## License

MIT
