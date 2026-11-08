//! Plane geometry for Turnspace: convex polygons, convex hulls, Minkowski sums, the wheelchair's
//! footprint, and filling a convex polygon onto the grid.

const std = @import("std");

pub const Vec2 = struct {
    x: f64,
    y: f64,

    pub fn add(a: Vec2, b: Vec2) Vec2 {
        return .{ .x = a.x + b.x, .y = a.y + b.y };
    }
    pub fn sub(a: Vec2, b: Vec2) Vec2 {
        return .{ .x = a.x - b.x, .y = a.y - b.y };
    }
    pub fn neg(a: Vec2) Vec2 {
        return .{ .x = -a.x, .y = -a.y };
    }
    pub fn rot(a: Vec2, ang: f64) Vec2 {
        const c = @cos(ang);
        const s = @sin(ang);
        return .{ .x = a.x * c - a.y * s, .y = a.x * s + a.y * c };
    }
    pub fn len(a: Vec2) f64 {
        return @sqrt(a.x * a.x + a.y * a.y);
    }
};

/// Largest hull Turnspace builds: footprint samples (64) plus their sums with an obstacle.
pub const MAX_PTS = 512;

/// A convex polygon, counter-clockwise, at most MAX_HULL vertices.
pub const MAX_HULL = 128;
pub const Poly = struct {
    n: usize = 0,
    v: [MAX_HULL]Vec2 = undefined,

    pub fn slice(self: *const Poly) []const Vec2 {
        return self.v[0..self.n];
    }

    pub fn area(self: *const Poly) f64 {
        var a: f64 = 0;
        for (0..self.n) |i| {
            const p = self.v[i];
            const q = self.v[(i + 1) % self.n];
            a += p.x * q.y - q.x * p.y;
        }
        return a / 2;
    }

    /// True if p is inside or on the boundary.
    pub fn contains(self: *const Poly, p: Vec2) bool {
        if (self.n < 3) return false;
        for (0..self.n) |i| {
            const a = self.v[i];
            const b = self.v[(i + 1) % self.n];
            if (cross(b.sub(a), p.sub(a)) < -1e-12) return false;
        }
        return true;
    }
};

pub fn cross(a: Vec2, b: Vec2) f64 {
    return a.x * b.y - a.y * b.x;
}

fn lessXY(_: void, a: Vec2, b: Vec2) bool {
    return a.x < b.x or (a.x == b.x and a.y < b.y);
}

/// Convex hull by Andrew's monotone chain. Sorts `pts` in place. Collinear points are dropped.
pub fn hull(pts: []Vec2) Poly {
    var out = Poly{};
    if (pts.len == 0) return out;
    std.mem.sort(Vec2, pts, {}, lessXY);
    var tmp: [2 * MAX_PTS + 2]Vec2 = undefined;
    var k: usize = 0;
    for (pts) |p| { // lower hull
        while (k >= 2 and cross(tmp[k - 1].sub(tmp[k - 2]), p.sub(tmp[k - 2])) <= 0) k -= 1;
        tmp[k] = p;
        k += 1;
    }
    const lower = k + 1;
    var i = pts.len - 1;
    while (i > 0) { // upper hull
        i -= 1;
        const p = pts[i];
        while (k >= lower and cross(tmp[k - 1].sub(tmp[k - 2]), p.sub(tmp[k - 2])) <= 0) k -= 1;
        tmp[k] = p;
        k += 1;
    }
    const n = if (k > 1) k - 1 else k;
    out.n = @min(n, MAX_HULL);
    @memcpy(out.v[0..out.n], tmp[0..out.n]);
    return out;
}

/// A ⊕ B for convex A and B: the hull of every pairwise vertex sum.
pub fn minkowski(a: []const Vec2, b: []const Vec2) Poly {
    var pts: [MAX_PTS]Vec2 = undefined;
    var n: usize = 0;
    for (a) |p| for (b) |q| {
        if (n < MAX_PTS) {
            pts[n] = p.add(q);
            n += 1;
        }
    };
    return hull(pts[0..n]);
}

/// The wheelchair seen from above: a rectangle `length` long and `width` wide, grown by `margin`
/// on every side, with the pivot (the point it turns about) `pivot` metres from the back edge.
pub const Chair = struct {
    length: f64,
    width: f64,
    pivot: f64,
    margin: f64,

    /// The four corners relative to the pivot, facing along +x, counter-clockwise.
    pub fn corners(c: Chair) [4]Vec2 {
        const back = -c.pivot - c.margin;
        const front = c.length - c.pivot + c.margin;
        const half = c.width / 2 + c.margin;
        return .{ .{ .x = back, .y = -half }, .{ .x = front, .y = -half }, .{ .x = front, .y = half }, .{ .x = back, .y = half } };
    }

    /// Radius of the circle the chair sweeps when it turns fully about its pivot.
    pub fn turnRadius(c: Chair) f64 {
        var r: f64 = 0;
        for (c.corners()) |p| r = @max(r, p.len());
        return r;
    }
};

/// The chair's footprint turned to `ang`, negated (so obstacle ⊕ result is the set of pivot
/// positions that collide).
pub fn footprintNeg(c: Chair, ang: f64) Poly {
    var pts: [4]Vec2 = undefined;
    for (c.corners(), 0..) |p, i| pts[i] = p.rot(ang).neg();
    return hull(&pts);
}

pub const MAX_PIECES = 16;

/// The area the chair sweeps turning from `a0` to `a1` about its pivot, negated, as a union of
/// convex pieces: one per 2-degree sub-turn, the hull of the footprints at its two ends with
/// every corner pushed out from the pivot by 1/cos(step/2). Each piece contains its sub-turn's
/// sweep (every point travels on an arc inside the triangle from the pivot to the chord), and
/// over-covers by at most (half the chair's length) * sin(1 degree), about 9 mm.
pub fn sweepPieces(c: Chair, a0: f64, a1: f64, out: *[MAX_PIECES]Poly) usize {
    const steps: usize = @intFromFloat(@max(1.0, @min(@as(f64, MAX_PIECES), @ceil(@abs(a1 - a0) / (2.0 * std.math.pi / 180.0)))));
    const nsteps: f64 = @floatFromInt(steps);
    const grow = 1.0 / @cos(@abs(a1 - a0) / nsteps / 2.0);
    for (0..steps) |s| {
        var pts: [8]Vec2 = undefined;
        var n: usize = 0;
        for (0..2) |e| {
            const t = a0 + (a1 - a0) * @as(f64, @floatFromInt(s + e)) / nsteps;
            for (c.corners()) |p| {
                const q = p.rot(t);
                pts[n] = Vec2.neg(.{ .x = q.x * grow, .y = q.y * grow });
                n += 1;
            }
        }
        out[s] = hull(&pts);
    }
    return steps;
}

/// Calls `f(ctx, i, j)` for every grid cell (cell size `h`, `nx` by `ny` cells) whose centre lies
/// inside the convex polygon.
pub fn fill(p: *const Poly, h: f64, nx: usize, ny: usize, ctx: anytype, comptime f: fn (@TypeOf(ctx), usize, usize) void) void {
    if (p.n < 3) return;
    var ymin = p.v[0].y;
    var ymax = p.v[0].y;
    for (p.slice()) |q| {
        ymin = @min(ymin, q.y);
        ymax = @max(ymax, q.y);
    }
    const j0 = clampIdx(@ceil(ymin / h - 0.5), ny);
    const j1 = clampIdx(@floor(ymax / h - 0.5), ny);
    if (j1 < 0 or j0 >= @as(i64, @intCast(ny)) or j0 > j1) return;
    var j = @max(j0, 0);
    while (j <= @min(j1, @as(i64, @intCast(ny)) - 1)) : (j += 1) {
        const y = (@as(f64, @floatFromInt(j)) + 0.5) * h;
        var lo = std.math.inf(f64);
        var hi = -std.math.inf(f64);
        for (0..p.n) |e| {
            const a = p.v[e];
            const b = p.v[(e + 1) % p.n];
            if ((a.y <= y and b.y >= y) or (b.y <= y and a.y >= y)) {
                if (a.y == b.y) {
                    lo = @min(lo, @min(a.x, b.x));
                    hi = @max(hi, @max(a.x, b.x));
                } else {
                    const x = a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y);
                    lo = @min(lo, x);
                    hi = @max(hi, x);
                }
            }
        }
        if (lo > hi) continue;
        const c0 = clampIdx(@ceil(lo / h - 0.5), nx);
        const c1 = clampIdx(@floor(hi / h - 0.5), nx);
        if (c1 < 0 or c0 >= @as(i64, @intCast(nx)) or c0 > c1) continue;
        var i = @max(c0, 0);
        while (i <= @min(c1, @as(i64, @intCast(nx)) - 1)) : (i += 1) {
            f(ctx, @intCast(i), @intCast(j));
        }
    }
}

fn clampIdx(v: f64, n: usize) i64 {
    const lim: f64 = @floatFromInt(n + 1);
    return @intFromFloat(std.math.clamp(v, -1.0, lim));
}

// ---------------------------------------------------------------- tests

const testing = std.testing;

test "hull drops inner and collinear points" {
    var pts = [_]Vec2{ .{ .x = 0, .y = 0 }, .{ .x = 2, .y = 0 }, .{ .x = 1, .y = 0 }, .{ .x = 2, .y = 2 }, .{ .x = 0, .y = 2 }, .{ .x = 1, .y = 1 } };
    const h = hull(&pts);
    try testing.expectEqual(@as(usize, 4), h.n);
    try testing.expectApproxEqAbs(@as(f64, 4), h.area(), 1e-12);
}

test "minkowski of two rectangles is the rectangle of summed sides" {
    const a = [_]Vec2{ .{ .x = 0, .y = 0 }, .{ .x = 3, .y = 0 }, .{ .x = 3, .y = 1 }, .{ .x = 0, .y = 1 } };
    const b = [_]Vec2{ .{ .x = -1, .y = -0.5 }, .{ .x = 1, .y = -0.5 }, .{ .x = 1, .y = 0.5 }, .{ .x = -1, .y = 0.5 } };
    const m = minkowski(&a, &b);
    try testing.expectApproxEqAbs(@as(f64, 5 * 2), m.area(), 1e-12);
    try testing.expect(m.contains(.{ .x = -1, .y = -0.5 }));
    try testing.expect(!m.contains(.{ .x = -1.01, .y = 0 }));
}

test "the sweep pieces cover every footprint along the turn, and not much more" {
    const c = Chair{ .length = 1.0, .width = 0.6, .pivot = 0.3, .margin = 0.02 };
    var pieces: [MAX_PIECES]Poly = undefined;
    const n = sweepPieces(c, 0, 0.46, &pieces);
    try testing.expectEqual(@as(usize, 14), n);
    var t: f64 = 0;
    while (t <= 0.46) : (t += 0.002) {
        // corners and points along the sides
        for (0..4) |k| for (0..11) |f| {
            const a = c.corners()[k];
            const b = c.corners()[(k + 1) % 4];
            const fr = @as(f64, @floatFromInt(f)) / 10.0;
            const p = Vec2.neg(Vec2.rot(.{ .x = a.x + (b.x - a.x) * fr, .y = a.y + (b.y - a.y) * fr }, t));
            var inside = false;
            for (pieces[0..n]) |*q| inside = inside or q.contains(p);
            try testing.expect(inside);
        };
    }
    // Over one 2-degree sub-turn, a point 15 mm outside the side, halfway round, is not covered.
    const one = sweepPieces(c, 0, 0.034, &pieces);
    try testing.expectEqual(@as(usize, 1), one);
    const out = Vec2.neg(Vec2.rot(.{ .x = 0.2, .y = 0.32 + 0.015 }, 0.017));
    try testing.expect(!pieces[0].contains(out));
    const in = Vec2.neg(Vec2.rot(.{ .x = 0.2, .y = 0.32 }, 0.017));
    try testing.expect(pieces[0].contains(in));
    try testing.expectApproxEqAbs(@sqrt(0.72 * 0.72 + 0.32 * 0.32), c.turnRadius(), 1e-12);
}

const Counter = struct { n: usize = 0 };
fn countCell(c: *Counter, i: usize, j: usize) void {
    _ = i;
    _ = j;
    c.n += 1;
}

test "fill counts cell centres inside" {
    var p = Poly{};
    p.n = 4;
    p.v[0] = .{ .x = 0, .y = 0 };
    p.v[1] = .{ .x = 1, .y = 0 };
    p.v[2] = .{ .x = 1, .y = 0.5 };
    p.v[3] = .{ .x = 0, .y = 0.5 };
    var c = Counter{};
    fill(&p, 0.1, 100, 100, &c, countCell);
    try testing.expectEqual(@as(usize, 50), c.n);
    var off = Counter{}; // partly outside the grid: clipped
    fill(&p, 0.1, 5, 3, &off, countCell);
    try testing.expectEqual(@as(usize, 15), off.n);
}
