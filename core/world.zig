//! The world Turnspace plans in: the home's obstacles, the modifications that remove them, the
//! wheelchair and the goals, read from a flat list of numbers (checked strictly), and the
//! configuration space built from them.
//!
//! Configuration space: every pose of the chair is a cell (x, y, heading). Headings come from a
//! 16-direction lattice whose steps land exactly on grid cells: (1,0), (2,1), (1,1), (1,2), ...
//! For each pose the grid stores a bit mask of the obstacles the chair would overlap there (bit
//! 31 for walls and anything that can't be removed). A second set of 16 layers does the same for
//! turning on the spot from one heading to the next, using the area the chair sweeps.

const std = @import("std");
const geom = @import("geom.zig");
const Vec2 = geom.Vec2;

pub const CELL: f64 = 0.025; // metres
pub const MAX_NX: usize = 400; // 10 m
pub const MAX_NY: usize = 320; // 8 m
pub const NH: usize = 16;
pub const LAYERS: usize = 2 * NH;
pub const PERM: u32 = 1 << 31;
pub const MAX_REMOVABLE: usize = 31;
pub const MAX_OBS: usize = 400;
pub const MAX_MODS: usize = 32;
pub const MAX_GOALS: usize = 16;

/// The lattice: each heading's step in cells.
pub const DIRS = [NH][2]i32{
    .{ 1, 0 },  .{ 2, 1 },   .{ 1, 1 },   .{ 1, 2 },   .{ 0, 1 },  .{ -1, 2 }, .{ -1, 1 }, .{ -2, 1 },
    .{ -1, 0 }, .{ -2, -1 }, .{ -1, -1 }, .{ -1, -2 }, .{ 0, -1 }, .{ 1, -2 }, .{ 1, -1 }, .{ 2, -1 },
};

pub fn angle(h: usize) f64 {
    return std.math.atan2(@as(f64, @floatFromInt(DIRS[h][1])), @as(f64, @floatFromInt(DIRS[h][0])));
}

/// Turning from heading h to h+1 (mod 16): start and end angles, unwrapped.
pub fn turnAngles(h: usize) [2]f64 {
    const a0 = angle(h);
    var a1 = angle((h + 1) % NH);
    if (a1 < a0) a1 += 2 * std.math.pi;
    return .{ a0, a1 };
}

pub const Obstacle = struct {
    /// 0..30 for something a modification can remove; null for permanent.
    bit: ?u5,
    poly: geom.Poly,
};

pub const Mod = struct { cost: f64, mask: u32 };

pub const GoalKind = enum(u8) { reach = 0, turn = 1 };
pub const Goal = struct {
    kind: GoalKind,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    /// Which headings count as arriving (bit h); turn goals ignore it.
    headings: u16,
};

pub const Error = error{ BadInput, OutOfMemory, TooComplex };

pub const World = struct {
    nx: usize,
    ny: usize,
    chair: geom.Chair,
    start: [3]usize,
    obstacles: std.ArrayList(Obstacle),
    mods: std.ArrayList(Mod),
    goals: std.ArrayList(Goal),
    /// LAYERS * ny * nx masks; see `node`.
    mask: []u32,
    alloc: std.mem.Allocator,

    pub fn deinit(w: *World) void {
        w.obstacles.deinit();
        w.mods.deinit();
        w.goals.deinit();
        w.alloc.free(w.mask);
    }

    pub fn nodes(w: *const World) usize {
        return LAYERS * w.nx * w.ny;
    }
    /// Pose node for cell (i, j) and heading h; rotation node for layer NH + h.
    pub fn node(w: *const World, layer: usize, i: usize, j: usize) usize {
        return (layer * w.ny + j) * w.nx + i;
    }
    pub fn unpack(w: *const World, n: usize) [3]usize {
        const per = w.nx * w.ny;
        return .{ n % w.nx, (n % per) / w.nx, n / per };
    }
    pub fn centre(i: usize, j: usize) Vec2 {
        return .{ .x = (@as(f64, @floatFromInt(i)) + 0.5) * CELL, .y = (@as(f64, @floatFromInt(j)) + 0.5) * CELL };
    }
};

/// Reads the input numbers; see the README of the core for the layout. Rejects anything out of
/// range: NaN, infinities, sizes, counts, coordinates far outside the plan.
pub fn parse(alloc: std.mem.Allocator, in: []const f64) Error!World {
    var r = Reader{ .in = in };
    if ((try r.num(1, 1)) != 1) return error.BadInput;
    const wm = try r.num(1, @as(f64, @floatFromInt(MAX_NX)) * CELL);
    const hm = try r.num(1, @as(f64, @floatFromInt(MAX_NY)) * CELL);
    const chair = geom.Chair{
        .length = try r.num(0.5, 1.6),
        .width = try r.num(0.4, 0.9),
        .pivot = 0,
        .margin = 0,
    };
    var ch = chair;
    ch.pivot = try r.num(0, chair.length);
    ch.margin = try r.num(0, 0.1);
    const nx: usize = @intFromFloat(@round(wm / CELL));
    const ny: usize = @intFromFloat(@round(hm / CELL));
    const sx = try r.num(0, wm);
    const sy = try r.num(0, hm);
    const sh = try r.int(0, NH - 1);

    var w = World{
        .nx = nx,
        .ny = ny,
        .chair = ch,
        .start = .{ @min(nx - 1, @as(usize, @intFromFloat(sx / CELL))), @min(ny - 1, @as(usize, @intFromFloat(sy / CELL))), sh },
        .obstacles = std.ArrayList(Obstacle).init(alloc),
        .mods = std.ArrayList(Mod).init(alloc),
        .goals = std.ArrayList(Goal).init(alloc),
        .mask = &.{},
        .alloc = alloc,
    };
    errdefer w.deinit();

    const n_obs = try r.int(0, MAX_OBS);
    for (0..n_obs) |_| {
        const b = try r.num(-1, MAX_REMOVABLE - 1);
        if (b != @round(b)) return error.BadInput;
        var pts: [4]Vec2 = undefined;
        for (&pts) |*p| p.* = .{ .x = try r.num(-1, wm + 1), .y = try r.num(-1, hm + 1) };
        const poly = geom.hull(&pts);
        if (poly.n < 3) return error.BadInput; // degenerate
        try w.obstacles.append(.{ .bit = if (b < 0) null else @intFromFloat(b), .poly = poly });
    }
    // The edge of the plan is a wall.
    const e = 1.0;
    const borders = [4][4]f64{ .{ -e, -e, 0, hm + e }, .{ wm, -e, wm + e, hm + e }, .{ -e, -e, wm + e, 0 }, .{ -e, hm, wm + e, hm + e } };
    for (borders) |bd| {
        var pts = [4]Vec2{ .{ .x = bd[0], .y = bd[1] }, .{ .x = bd[2], .y = bd[1] }, .{ .x = bd[2], .y = bd[3] }, .{ .x = bd[0], .y = bd[3] } };
        try w.obstacles.append(.{ .bit = null, .poly = geom.hull(&pts) });
    }

    const n_mods = try r.int(0, MAX_MODS);
    for (0..n_mods) |_| {
        const cost = try r.num(0, 1e6);
        const m = try r.num(0, @as(f64, @floatFromInt(PERM - 1)));
        if (m != @round(m)) return error.BadInput;
        try w.mods.append(.{ .cost = cost, .mask = @intFromFloat(m) });
    }
    const n_goals = try r.int(1, MAX_GOALS);
    for (0..n_goals) |_| {
        const kind = try r.int(0, 1);
        const g = Goal{
            .kind = @enumFromInt(kind),
            .x0 = try r.num(0, wm),
            .y0 = try r.num(0, hm),
            .x1 = try r.num(0, wm),
            .y1 = try r.num(0, hm),
            .headings = @intCast(try r.int(0, 0xFFFF)),
        };
        if (g.x1 < g.x0 or g.y1 < g.y0) return error.BadInput;
        if (g.kind == .reach and g.headings == 0) return error.BadInput;
        try w.goals.append(g);
    }
    if (r.pos != in.len) return error.BadInput;

    w.mask = try alloc.alloc(u32, w.nodes());
    @memset(w.mask, 0);
    build(&w);
    settle(&w);
    return w;
}

/// If the chair doesn't fit at the start pose (a wall behind it, say), starts it at the nearest
/// pose that fits within half a metre, preferring the given heading.
fn settle(w: *World) void {
    const s = w.start;
    if (w.mask[w.node(s[2], s[0], s[1])] & PERM == 0) return;
    var best: ?[3]usize = null;
    var best_d: i64 = std.math.maxInt(i64);
    const reach: i64 = 20;
    var dj: i64 = -reach;
    while (dj <= reach) : (dj += 1) {
        var di: i64 = -reach;
        while (di <= reach) : (di += 1) {
            const i = @as(i64, @intCast(s[0])) + di;
            const j = @as(i64, @intCast(s[1])) + dj;
            if (i < 0 or j < 0 or i >= w.nx or j >= w.ny) continue;
            for (0..NH) |k| {
                const h = (s[2] + k) % NH;
                if (w.mask[w.node(h, @intCast(i), @intCast(j))] & PERM != 0) continue;
                const turn: i64 = @intCast(@min(k, NH - k));
                const d = (di * di + dj * dj) * 4 + turn * turn;
                if (d < best_d) {
                    best_d = d;
                    best = .{ @intCast(i), @intCast(j), h };
                }
            }
        }
    }
    if (best) |b| w.start = b;
}

const Reader = struct {
    in: []const f64,
    pos: usize = 0,

    fn num(r: *Reader, lo: f64, hi: f64) Error!f64 {
        if (r.pos >= r.in.len) return error.BadInput;
        const v = r.in[r.pos];
        r.pos += 1;
        if (!std.math.isFinite(v) or v < lo or v > hi) return error.BadInput;
        return v;
    }
    fn int(r: *Reader, lo: usize, hi: usize) Error!usize {
        const v = try r.num(@floatFromInt(lo), @floatFromInt(hi));
        if (v != @round(v)) return error.BadInput;
        return @intFromFloat(v);
    }
};

const Painter = struct {
    w: *World,
    layer: usize,
    bits: u32,
};
fn paint(p: *Painter, i: usize, j: usize) void {
    p.w.mask[p.w.node(p.layer, i, j)] |= p.bits;
}

/// Fills the masks: for each layer, every obstacle grown by the (negated) chair footprint.
fn build(w: *World) void {
    var pieces: [geom.MAX_PIECES]geom.Poly = undefined;
    for (0..LAYERS) |layer| {
        var n: usize = 1;
        if (layer < NH) {
            pieces[0] = geom.footprintNeg(w.chair, angle(layer));
        } else {
            const a = turnAngles(layer - NH);
            n = geom.sweepPieces(w.chair, a[0], a[1], &pieces);
        }
        for (w.obstacles.items) |*o| {
            var p = Painter{ .w = w, .layer = layer, .bits = if (o.bit) |b| @as(u32, 1) << b else PERM };
            for (pieces[0..n]) |*foot| {
                const grown = geom.minkowski(o.poly.slice(), foot.slice());
                geom.fill(&grown, CELL, w.nx, w.ny, &p, paint);
            }
        }
    }
}

// ---------------------------------------------------------------- tests

const testing = std.testing;

test "lattice headings go round in order" {
    var total: f64 = 0;
    for (0..NH) |h| {
        const t = turnAngles(h);
        try testing.expect(t[1] > t[0] and t[1] - t[0] < 0.5);
        total += t[1] - t[0];
    }
    try testing.expectApproxEqAbs(2 * std.math.pi, total, 1e-12);
}

test "bad input is refused" {
    const a = testing.allocator;
    const good = [_]f64{ 1, 2, 2, 1, 0.6, 0.3, 0.02, 1, 1, 0, 0, 0, 1, 0, 0, 0, 2, 2, 0xFFFF };
    var w = try parse(a, &good);
    w.deinit();
    var bad = good;
    bad[1] = std.math.nan(f64);
    try testing.expectError(error.BadInput, parse(a, &bad));
    bad = good;
    bad[1] = 50;
    try testing.expectError(error.BadInput, parse(a, &bad));
    bad = good;
    bad[18] = 0;
    try testing.expectError(error.BadInput, parse(a, &bad)); // a reach goal with no heading
    try testing.expectError(error.BadInput, parse(a, good[0..10]));
    const extra = good ++ [_]f64{1};
    try testing.expectError(error.BadInput, parse(a, &extra));
}
