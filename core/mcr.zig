//! Minimum constraint removal: which obstacles must go for the chair to reach each goal, and the
//! cheapest set of home modifications that clears them all.
//!
//! The search labels each region with the sets of obstacles a route to it has to pass through.
//! A label is kept only if no other label at that region needs a subset of its obstacles, so
//! each region ends up with an antichain of minimal sets. This is exact; the problem is NP-hard
//! in general (Hauser, 2014), and the cost shows up as the number of labels, which is capped.

const std = @import("std");
const W = @import("world.zig");
const G = @import("graph.zig");

pub const MAX_LABELS: usize = 3_000_000;
/// Options kept per goal for the joint search, cheapest first.
pub const MAX_OPTIONS: usize = 48;

const Label = struct { mask: u32, comp: u32, next: u32, dead: bool };

pub const Labels = struct {
    items: std.ArrayList(Label),
    head: []u32,
    alloc: std.mem.Allocator,

    pub fn deinit(l: *Labels) void {
        l.items.deinit();
        l.alloc.free(l.head);
    }

    /// Calls f for the obstacle mask of every live label at region c.
    pub fn at(l: *const Labels, c: u32) LabelIter {
        return .{ .l = l, .k = l.head[c] };
    }

    /// Adds a label unless one at the region already needs a subset; removes those it beats.
    fn insert(l: *Labels, c: u32, m: u32) W.Error!?u32 {
        var k = l.head[c];
        while (k != G.NONE) : (k = l.items.items[k].next) {
            const e = &l.items.items[k];
            if (!e.dead and e.mask & ~m == 0) return null;
        }
        k = l.head[c];
        while (k != G.NONE) : (k = l.items.items[k].next) {
            const e = &l.items.items[k];
            if (!e.dead and m & ~e.mask == 0) e.dead = true;
        }
        if (l.items.items.len >= MAX_LABELS) return error.TooComplex;
        const idx: u32 = @intCast(l.items.items.len);
        try l.items.append(.{ .mask = m, .comp = c, .next = l.head[c], .dead = false });
        l.head[c] = idx;
        return idx;
    }
};

pub const LabelIter = struct {
    l: *const Labels,
    k: u32,
    pub fn next(it: *LabelIter) ?u32 {
        while (it.k != G.NONE) {
            const e = it.l.items.items[it.k];
            it.k = e.next;
            if (!e.dead) return e.mask;
        }
        return null;
    }
};

/// Label-correcting search from the start pose's region.
pub fn search(alloc: std.mem.Allocator, w: *const W.World, r: *const G.Regions) W.Error!Labels {
    var l = Labels{ .items = std.ArrayList(Label).init(alloc), .head = try alloc.alloc(u32, r.count()), .alloc = alloc };
    errdefer l.deinit();
    @memset(l.head, G.NONE);
    const s = r.comp[w.node(w.start[2], w.start[0], w.start[1])];
    if (s == G.NONE) return l; // the chair doesn't fit where it starts
    var q: usize = 0;
    _ = try l.insert(s, r.cmask[s]);
    while (q < l.items.items.len) : (q += 1) {
        const cur = l.items.items[q];
        if (cur.dead) continue;
        for (r.neighbours(cur.comp)) |d| {
            _ = try l.insert(d, cur.mask | r.cmask[d]);
        }
    }
    return l;
}

/// Adds m to an antichain of minimal masks.
pub fn addMinimal(list: *std.ArrayList(u32), m: u32) !void {
    for (list.items) |e| if (e & ~m == 0) return;
    var k: usize = 0;
    while (k < list.items.len) {
        if (m & ~list.items[k] == 0) {
            _ = list.swapRemove(k);
        } else k += 1;
    }
    try list.append(m);
}

fn inGoal(g: W.Goal, i: usize, j: usize) bool {
    const p = W.World.centre(i, j);
    return p.x >= g.x0 and p.x <= g.x1 and p.y >= g.y0 and p.y <= g.y1;
}

/// The minimal obstacle sets that must be cleared for each way of achieving goal g.
pub fn goalSets(alloc: std.mem.Allocator, w: *const W.World, r: *const G.Regions, l: *const Labels, g: W.Goal) !std.ArrayList(u32) {
    var out = std.ArrayList(u32).init(alloc);
    errdefer out.deinit();
    for (0..w.ny) |j| for (0..w.nx) |i| {
        if (!inGoal(g, i, j)) continue;
        switch (g.kind) {
            .reach => for (0..W.NH) |h| {
                if (g.headings & (@as(u16, 1) << @intCast(h)) == 0) continue;
                const c = r.comp[w.node(h, i, j)];
                if (c == G.NONE) continue;
                var it = l.at(c);
                while (it.next()) |m| try addMinimal(&out, m);
            },
            .turn => {
                const u = turnMask(w, i, j);
                if (u & W.PERM != 0) continue;
                const c = r.comp[w.node(0, i, j)];
                var it = l.at(c);
                while (it.next()) |m| try addMinimal(&out, m | u);
            },
        }
    };
    return out;
}

/// Everything the chair touches turning all the way round at cell (i, j).
pub fn turnMask(w: *const W.World, i: usize, j: usize) u32 {
    var u: u32 = 0;
    for (0..W.LAYERS) |layer| u |= w.mask[w.node(layer, i, j)];
    return u;
}

/// Which modifications clear an obstacle set most cheaply.
pub const Cover = struct { cost: f64, mods: u32 };
pub const INF = std.math.inf(f64);

pub const Coverer = struct {
    mods: []const W.Mod,
    memo: std.AutoHashMap(u32, Cover),

    pub fn init(alloc: std.mem.Allocator, mods: []const W.Mod) Coverer {
        return .{ .mods = mods, .memo = std.AutoHashMap(u32, Cover).init(alloc) };
    }
    pub fn deinit(c: *Coverer) void {
        c.memo.deinit();
    }

    /// Exact minimum-cost set cover by branching on the lowest uncovered obstacle.
    pub fn best(c: *Coverer, need: u32) !Cover {
        if (need == 0) return .{ .cost = 0, .mods = 0 };
        if (c.memo.get(need)) |v| return v;
        const bit = need & (~need + 1);
        var out = Cover{ .cost = INF, .mods = 0 };
        for (c.mods, 0..) |m, k| {
            if (m.mask & bit == 0) continue;
            const rest = try c.best(need & ~m.mask);
            if (rest.cost + m.cost < out.cost) out = .{ .cost = rest.cost + m.cost, .mods = rest.mods | (@as(u32, 1) << @intCast(k)) };
        }
        try c.memo.put(need, out);
        return out;
    }
};

pub const Option = struct { obstacles: u32, cost: f64, mods: u32 };

fn byCost(_: void, a: Option, b: Option) bool {
    return a.cost < b.cost or (a.cost == b.cost and @popCount(a.mods) < @popCount(b.mods));
}

/// A goal's ways to succeed (one per minimal obstacle set that some modifications can clear),
/// cheapest first.
pub fn options(alloc: std.mem.Allocator, cov: *Coverer, sets: []const u32) !std.ArrayList(Option) {
    var out = std.ArrayList(Option).init(alloc);
    errdefer out.deinit();
    for (sets) |s| {
        const c = try cov.best(s);
        if (c.cost == INF) continue;
        try out.append(.{ .obstacles = s, .cost = c.cost, .mods = c.mods });
    }
    std.mem.sort(Option, out.items, {}, byCost);
    return out;
}

pub const Plan = struct { cost: f64, mods: u32, exact: bool };

const Joint = struct {
    cov: *Coverer,
    opts: []const []const Option,
    best: Plan,
};

fn joint(j: *Joint, gi: usize, need: u32) !void {
    const c = try j.cov.best(need);
    if (c.cost >= j.best.cost) return;
    if (gi == j.opts.len) {
        j.best.cost = c.cost;
        j.best.mods = c.mods;
        return;
    }
    for (j.opts[gi]) |o| try joint(j, gi + 1, need | o.obstacles);
}

/// The cheapest modifications that achieve every goal in `opts` (each needs one of its options).
/// Branch and bound: the cover cost of what is needed so far is a lower bound.
pub fn plan(cov: *Coverer, opts: []const []const Option, trimmed: bool) !Plan {
    var j = Joint{ .cov = cov, .opts = opts, .best = .{ .cost = INF, .mods = 0, .exact = !trimmed } };
    try joint(&j, 0, 0);
    return j.best;
}
