# How Turnspace works

## 1. Architecture

```
homes/*.json ──checkHome──▶ home ──compile(chair, allowed changes)──▶ obstacles + changes + numbers
                                                                            │  (worker)
                                                        ┌───────────────────▼──────────────────┐
                                                        │ Zig core (WebAssembly, no imports)    │
                                                        │  world: parse, 32 C-space layers      │
                                                        │  graph: union-find into regions       │
                                                        │  mcr:   label search, set cover, plan │
                                                        │  route: Dijkstra, reach maps          │
                                                        └───────────────────┬──────────────────┘
                                         decode ◀── output numbers ─────────┘
                                            │
                     plan.js: goals, plan, changes ── scene3d.js (three.js) ── plan2d.js (canvas)
```

The page compiles a home into flat numbers, the worker hands them to the core, and the results come back as numbers. No text crosses into the WebAssembly, and nothing is imported from the page.

## 2. File tour

- **`core/geom.zig`:**
  - `hull` is Andrew's monotone chain.
  - `minkowski` is the hull of all pairwise vertex sums, which is exact for convex shapes.
  - `Chair` gives the footprint relative to the pivot.
  - `sweepPieces` covers the area swept while turning, in convex pieces.
  - `fill` scans a convex polygon onto grid cell centres.
- **`core/world.zig`:**
  - `parse` reads the numbers with range checks.
  - `build` paints each obstacle's grown shape into 16 heading layers and 16 turning layers, as bit masks: bit *k* is removable obstacle *k*, and bit 31 is "never".
  - `settle` nudges an impossible start pose to the nearest one that fits.
- **`core/graph.zig`:**
  - `eachEdge` enumerates the moves.
  - `regions` merges poses with equal masks by union-find, numbers the roots in one pass, and builds the region adjacency in compressed sparse rows.
- **`core/mcr.zig`:**
  - `search` is the label-setting minimum constraint removal.
  - `goalSets` collects each goal's minimal obstacle sets.
  - `Coverer` is the exact memoised set cover.
  - `plan` is the branch-and-bound across goals.
- **`core/route.zig`:** Dijkstra with forward, reverse and turning costs, plus backtracking and reach maps.
- **`src/web/model.js`:**
  - validates home files;
  - splits each door into leaf, stop and the wall beside the frame;
  - assigns bits only to obstacles that some allowed change removes;
  - writes the numbers.
- **`src/web/scene3d.js` / `plan2d.js`:** the 3D view and the draggable floor plan.

## 3. Key ideas

**Configuration space.** The chair's pivot can be at (x, y) facing θ exactly when the footprint there touches nothing. For a convex obstacle O and the chair's footprint F turned to θ, the bad pivot positions are O ⊕ (−F_θ), a convex polygon. Painting all of them gives the configuration space, one layer per heading.

**A lattice of headings.** The 16 headings are the directions of (1,0), (2,1), (1,1), (1,2) and their reflections. Each forward step lands exactly on another cell, so moves are exact on the grid. Driving along the chair's own axis sweeps exactly the union of the start and end footprints, so no extra checking is needed.

**Turning safely.** The area swept by a turning rectangle isn't convex, and a convex hull of the whole turn would block things that don't collide. Turnspace instead splits each turn into 2° pieces. Each piece is the hull of the footprints at its two ends, with every corner pushed out by 1/cos(1°). Each point of the chair travels on an arc that stays inside the triangle from the pivot to its chord. So the pieces contain the real sweep, and over-cover by at most about 9 mm. A test samples the chair's edges through a turn to check it.

**Regions.** Neighbouring poses that touch exactly the same obstacles behave identically for the search, so union-find merges them. About 3.9 million poses become a few thousand regions.

**Minimum constraint removal, exactly.** A label is a set of obstacles that a route to a region passes through. Labels spread along region edges, gaining each new region's obstacles. A new label is dropped if the region already has a subset of it, and it evicts any supersets. Every region then holds exactly its minimal sets: the antichain. The problem is NP-hard (Hauser 2014), so the label count is capped, and the answer says whether it stayed exact.

**From obstacles to money.** Several changes can remove the same piece (taking a door off, or fitting a cavity slider, both remove the leaf and the stop). So the cheapest way to clear a set is a weighted set cover. It's solved exactly by branching on the lowest uncovered obstacle and memoising. The joint plan chooses one minimal set per goal, so that the cover of the union is cheapest. The cover cost of what's needed so far is a valid lower bound, so branch and bound prunes hard.

**Zig features used:**
- explicit allocators (`std.heap.wasm_allocator` in the browser, the testing allocator in tests, which fails on leaks);
- error unions with `try`/`errdefer`;
- `comptime` callback parameters for `fill` and `eachEdge`, so there are no function pointers or allocation in the hot loops;
- packed bit masks in `u32`, and `@popCount`;
- `std.PriorityQueue` and `std.AutoHashMap`;
- `export fn` for the WebAssembly interface, with `-fno-entry -rdynamic`;
- `zig test -O ReleaseSafe`, which keeps bounds and overflow checks while running fast.

## 4. Interview questions

**Q: How do you know the "exact cheapest" claim is true?**
A: Three layers:
- **Each step is exact.** The label search keeps every minimal obstacle set (subset dominance only drops sets that can never be better), the set cover is exhaustive branching with memoisation, and the branch and bound only prunes with a valid lower bound.
- **Brute force.** On random small homes with removable boxes and changes that overlap, the test tries every combination of changes, runs a plain Dijkstra for each, and compares: per-goal cheapest, joint cheapest and "reachable today" must match exactly.
- **End to end.** For the example homes and every chair, a route must exist with the plan's changes exactly when a goal is called possible, and with no changes exactly when it's called "today".

**Q: Why not just check door widths against a standard?**
A: Because access fails in turns, not only at the narrowest point. A 1,000 mm hall and an 870 mm opening can pass a width check and still not let a manual chair swing in, since its footplates sweep a 1.7 m circle about the back wheels. Configuration space captures position *and* orientation together. It also prices fixes that width rules can't see: a swing-clear hinge or moving a hall table may beat widening a frame.

**Q: What would you change to make it scale to a whole house at finer resolution?**
A: Several things:
- **Memory:** the masks and region labels dominate it, so move to a coarse-to-fine scheme (plan at 5 cm, refine near obstacles), or store masks run-length encoded along rows.
- **The search:** it's exponential only in the number of removable obstacles a route touches. Grouping changes, as with doors split into three pieces, and pruning by budget keep it small.
- **Turning:** the 16-heading lattice could become a 32-heading lattice, at twice the memory, for tight spaces.
- **Throughput:** the core is single-threaded; the per-layer painting is embarrassingly parallel, for WebAssembly threads.

## 5. Extension ideas

- **Door handles and approach space:** model the clear floor needed on the pull side of a door, and whether the chair can reach the handle.
- **Continuous refinement:** after the grid search, smooth the route into arcs and verify it with exact collision checks against the real footprint.
- **Budget mode:** "with $3,000, which places can I reach?", a maximum-coverage version of the joint plan.
- **Scanning a home:** import a floor plan from a phone's room scan instead of typing JSON.
