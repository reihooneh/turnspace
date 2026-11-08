# Security

Turnspace is a static website. All of its work happens in the visitor's browser: there is no server code, no account, no database, no analytics and no third-party script. The attack surface is small but not zero, and this is how it is handled. No software is perfectly secure; if you find a problem, please report it (see the end).

## What an attacker could try, and what stops them

| Threat | Defence |
|---|---|
| **A hostile plan file**, opened with "Load a plan (JSON)", trying to run script in the page, pollute prototypes, or crash or hang the tab | **Size:** the file is checked before it's read (200 KB).<br>**Parsing:** `JSON.parse` only, then `checkHome`. Only plain objects are accepted, and an unknown key (including `__proto__`) is refused.<br>**Values:** every number is checked for type, finiteness and range. Walls must be straight. Kinds and changes come from fixed lists.<br>**Text:** names may not contain `<`, `>`, control characters or invisible direction marks.<br>**Limits:** 120 walls, 16 doors, 60 pieces of furniture, 8 steps, 12 goals and a 10 × 8 m plan.<br>**Errors:** messages never repeat the file's contents. |
| **Cross-site scripting** through names shown in the page | The page never builds HTML from strings. Every element is made with `createElement` or `createElementNS` and filled with `textContent`. A test fails the build if `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` or `new Function` appear in the shipped code. |
| **Injected or third-party script** | **CSP:** every page has a strict Content-Security-Policy: `default-src 'none'; script-src 'self' 'wasm-unsafe-eval'`, with `base-uri 'none'` and `form-action 'none'`.<br>**Nothing inline:** no inline scripts, styles or handlers.<br>**WebAssembly:** `'wasm-unsafe-eval'` lets the page compile its own WebAssembly file and nothing else.<br>**Self-hosted:** three.js and the fonts are self-hosted and pinned.<br>**Tested:** the tests check every built page for all of this. |
| **Memory errors in the core** | **Language:** the core is Zig, built with `ReleaseSmall` for the site. The tests run it with `ReleaseSafe`, which keeps bounds and overflow checks.<br>**Validation:** the input reader rejects NaN, infinities, out-of-range sizes, counts, coordinates and costs, non-integer bit masks, and any extra numbers.<br>**Memory:** it is capped (256 MB), and every allocation failure becomes an error code.<br>**Imports:** the module imports nothing from the page; a test checks this. |
| **A crafted message to the worker** | The worker accepts four message shapes and checks every field (array length, finite numbers, integer masks and indices in range) before calling the core. |
| **Denial of service** (a plan that makes the search run for ever) | **Size limits:** the plan's size limits bound the number of poses (about 4 million).<br>**Label cap:** the exact search is capped at 3 million labels, and returns "too complicated" rather than running away.<br>**Worker:** it runs in a worker, so the page stays responsive. |
| **Path traversal** in the local preview server (`scripts/serve.mjs`) | **Scope:** it serves only files inside `site/`, with a fixed list of content types.<br>**Paths:** they are normalised and checked to stay inside the folder, and the tests try `../` tricks against it.<br>**Live site:** it is served by GitHub Pages. |
| **Supply chain** | **Runtime:** no runtime dependencies beyond the vendored, pinned three.js and two font packages.<br>**Pinned tools:** development dependencies are pinned in `package-lock.json`, and the Zig compiler is pinned (`ziglang==0.14.1`).<br>**CI:** it runs `npm audit`, and the workflow has read-only permissions except for the Pages deploy job. |

## Privacy

Plans you load are read in your browser and never sent anywhere. "Download this plan" creates the file locally. The site sets `referrer` to `no-referrer`.

## Limits

Turnspace is a planning aid, not an access assessment (see HOW-IT-WORKS.md for what it models and what it doesn't). Check a real home with an occupational therapist and the chair that will be used.

## Reporting a problem

Please open a private security advisory on the GitHub repository (Security → Report a vulnerability), or an issue if the problem isn't sensitive. Include what you did and what happened. Fixes are made on `main` and deployed automatically.
