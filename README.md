# Turnspace

**Every wheelchair turn, checked before you renovate.** Turnspace tries every position and angle a wheelchair could take in a home. It finds where the chair gets stuck, and works out the exact cheapest set of changes that gets it to every place that matters: swing-clear hinges, a door off, a wider doorway, a ramp, a wall-hung basin, a table moved.

**Live:** https://reihooneh.github.io/turnspace/

![The example cottage in 3D, with the wheelchair's reachable floor painted green](docs/home.png)

Built with Zig compiled to WebAssembly (no imports), configuration-space motion planning, exact minimum constraint removal, set cover, and three.js. Field: assistive technology and accessible housing, robotics motion planning.

## Why

Door widths aren't the whole story. A manual chair that fits through an 870 mm doorway head-on may not be able to swing into it from a one-metre hallway. An open door eats 40 mm of its own opening, and the stop another 12. A mid-wheel-drive chair turns about its middle; a manual chair about its back wheels, so its footplates sweep wide. Home-modification decisions are usually made with a tape measure and rules of thumb. Turnspace checks the whole movement, for the actual chair, and prices the options.

## What it does

- **Plans every move.** The floor is split into 2.5 cm squares. The chair can face 16 headings on a lattice whose steps land exactly on the grid, can drive forwards or backwards, and can turn on the spot, about its own pivot. That gives about 4 million poses for a 10 × 8 m plan.
- **Knows what's removable.** Each pose records which obstacles the chair would touch. Walls are fixed; door leaves, stops, the wall beside a frame, steps and furniture can be removed by the changes you allow.
- **Finds the minimal "what has to go"** for each goal: beside the bed, in front of the toilet, at the sink, turning round in the kitchen. It solves minimum constraint removal exactly with a label-setting search over regions of configuration space.
- **Prices the cheapest plan.** It solves an exact weighted set cover per goal, then a branch-and-bound over all the goals together.
- **Shows it.** A 3D home cut away at waist height, with the chair driving its route, the reachable floor painted green (blue where it can turn right round), what's in the way in red, and what the plan changes in amber. There's also a floor plan where you can drag furniture.
- **Explains it.** An interactive hallway-and-door explainer shows the configuration-space slices the planner searches. A chart, computed live, shows the narrowest door each chair can turn into at each hall width.

## Pages

![The checker: places that matter, the cheapest plan, and the 3D home](docs/plan.png)

![The explainer: a hall and a side door, and one slice of configuration space](docs/turning.png)


| Page | What's on it |
|---|---|
| [Home](https://reihooneh.github.io/turnspace/) | The example cottage analysed live in your browser, in 3D |
| [Check a home](https://reihooneh.github.io/turnspace/plan.html) | The checker: two example homes or your own plan (JSON), four chair types or custom measurements, goals, the plan, changes you'd consider, furniture you can move |
| [Why turns are hard](https://reihooneh.github.io/turnspace/turning.html) | Hall width, door width and chair type, with the verdict, the route and the configuration-space slice; plus the narrowest-door chart |
| [How it works](https://reihooneh.github.io/turnspace/method.html) | The method, how it's tested, and where to be careful |

## Run it

```bash
python3 -m pip install ziglang==0.14.1   # or any zig 0.14.1: make ZIG=zig ...
npm ci
make test-core          # Zig tests: geometry with known answers, and the search against brute force
npm run build           # WebAssembly + site
npm test                # home model and WebAssembly tests
npx playwright install chromium && npm run test:web   # every page at three sizes
npm run serve           # http://127.0.0.1:4173/
```

## Tests

- **Core (Zig).**
  - A doorway passes the chair at 4 cm wider than the chair's footprint and blocks it at 4 cm narrower.
  - A full turn on the spot works in a square 6 cm wider than the turning circle and fails at 4 cm narrower.
  - Every point on the chair's edge, at every angle of a turn, lies inside the sweep pieces.
  - On random small homes, the per-goal cheapest cost, the joint cheapest cost and "reachable today" all match brute force over every set of changes.
- **Engine (Node).**
  - For both homes and all four chairs, a route exists today exactly when the analysis says "today", and with the plan exactly when it says "possible".
  - Routes move one lattice step at a time and end inside the goal.
  - Hostile homes and bad numbers are refused, and the WebAssembly module has no imports.
- **Browser (Playwright).**
  - Every page is opened at phone, tablet and desktop sizes, checking for errors, sideways scrolling, overlapping text or controls, and SVG drawn outside its box.
  - The checker is driven end to end: views, ruling a change out, changing the chair, nudging furniture, download, and switching homes.
  - Hostile files are loaded.
  - The explainer's verdict and chart are checked.
  - Every built page is checked for its strict CSP and for having no inline code.

## Security

See [SECURITY.md](SECURITY.md). In short:

- **Static site:** everything runs in the browser, with no server, account, tracking or third-party scripts.
- **Strict CSP:** `default-src 'none'`, nothing inline, and `'wasm-unsafe-eval'` only for its own WebAssembly.
- **No HTML from strings:** the page is built with DOM calls only, and a test enforces it.
- **Untrusted plan files:** they are size-capped, strictly validated (unknown fields, `__proto__`, non-finite numbers and markup in names are refused), and never echoed in errors.
- **The core:** it re-validates every number, has capped memory, a capped search and no imports.
- **Dependencies:** pinned, and audited in CI.

## Limits

- **Simplified model:** real chairs aren't rectangles, and the 16 headings are coarse (in a very tight spot, a route that needs an in-between angle may be missed, which errs towards "can't").
- **Not modelled:** steps are walls until a ramp removes them. Slopes, reaching door handles and transfers aren't modelled.
- **Prices:** they are typical Australian figures for comparing options, not quotes.
- **Not an assessment:** it doesn't check compliance with AS 1428.1 or the Livable Housing Design Standard. Check with an occupational therapist.

## Files

| Path | What it is |
|---|---|
| `core/geom.zig` | Convex hulls, Minkowski sums, the chair's footprint and turning sweep, filling polygons onto the grid |
| `core/world.zig` | Reading and checking the input numbers; building the 32 configuration-space layers |
| `core/graph.zig` | Moves between poses; union-find into regions; the region graph |
| `core/mcr.zig` | Minimum constraint removal (label setting with subset dominance), set cover, the joint plan |
| `core/route.zig` | Dijkstra routes, goal targets, reach maps |
| `core/engine.zig`, `core/wasm.zig` | The analysis, and the WebAssembly interface |
| `core/tests.zig` | Core tests, including brute force |
| `src/web/model.js` | Home descriptions: validation, doors into pieces, changes, the numbers for the core |
| `src/web/*.js`, `src/pages/*.html`, `src/css/site.css` | The site: worker, 3D scene, floor plan, pages |
| `homes/*.json` | The example homes |
| `tests/` | Engine and browser tests |

More detail: [HOW-IT-WORKS.md](HOW-IT-WORKS.md).

## License

MIT. three.js (MIT), Bricolage Grotesque and Atkinson Hyperlegible (SIL OFL) are vendored with their licences.
