//! Tests for the whole core: geometry facts the planner must respect, and the search compared
//! with brute force over every set of modifications.
//!     zig test -O ReleaseSafe core/tests.zig

const std = @import("std");
const E = @import("engine.zig");
const W = E.W;
const testing = std.testing;

test {
    _ = @import("geom.zig");
    _ = @import("world.zig");
}

/// Builds the input numbers for a world.
const Builder = struct {
    v: std.ArrayList(f64),
    obs: std.ArrayList([9]f64),
    mods: std.ArrayList([2]f64),
    goals: std.ArrayList([6]f64),

    fn init(a: std.mem.Allocator) Builder {
        return .{ .v = std.ArrayList(f64).init(a), .obs = std.ArrayList([9]f64).init(a), .mods = std.ArrayList([2]f64).init(a), .goals = std.ArrayList([6]f64).init(a) };
    }
    fn deinit(b: *Builder) void {
        b.v.deinit();
        b.obs.deinit();
        b.mods.deinit();
        b.goals.deinit();
    }
    fn rect(b: *Builder, bit: f64, x0: f64, y0: f64, x1: f64, y1: f64) !void {
        try b.obs.append(.{ bit, x0, y0, x1, y0, x1, y1, x0, y1 });
    }
    fn finish(b: *Builder, wm: f64, hm: f64, chair: [4]f64, start: [3]f64) ![]f64 {
        b.v.clearRetainingCapacity();
        try b.v.appendSlice(&.{ 1, wm, hm });
        try b.v.appendSlice(&chair);
        try b.v.appendSlice(&start);
        try b.v.append(@floatFromInt(b.obs.items.len));
        for (b.obs.items) |o| try b.v.appendSlice(&o);
        try b.v.append(@floatFromInt(b.mods.items.len));
        for (b.mods.items) |m| try b.v.appendSlice(&m);
        try b.v.append(@floatFromInt(b.goals.items.len));
        for (b.goals.items) |g| try b.v.appendSlice(&g);
        return b.v.items;
    }
};

const CHAIR = [4]f64{ 0.9, 0.6, 0.3, 0.0 };

/// Two rooms, a wall between them at x = 2 with an opening `gap` wide, the chair in the left.
fn doorway(a: std.mem.Allocator, gap: f64) !bool {
    var b = Builder.init(a);
    defer b.deinit();
    const y0 = 1.5 - gap / 2;
    try b.rect(-1, 2.0, 0, 2.1, y0);
    try b.rect(-1, 2.0, y0 + gap, 2.1, 3);
    try b.goals.append(.{ 0, 3.0, 0.5, 3.5, 2.5, 0xFFFF });
    var w = try W.parse(a, try b.finish(4, 3, CHAIR, .{ 0.8, 1.5, 0 }));
    defer w.deinit();
    var an = try E.analyse(a, &w);
    defer an.deinit();
    return an.goals[0].now;
}

test "a doorway passes the chair when it is wider than the chair, not narrower" {
    const a = testing.allocator;
    // Width 0.6 m: half a cell either way of slack from the grid.
    try testing.expect(try doorway(a, 0.6 + 0.04));
    try testing.expect(!try doorway(a, 0.6 - 0.04));
}

/// A square room `side` metres across; can the chair turn all the way round in it?
fn turnInSquare(a: std.mem.Allocator, side: f64) !bool {
    var b = Builder.init(a);
    defer b.deinit();
    const o = 0.3;
    try b.rect(-1, 0, 0, o, side + 2 * o);
    try b.rect(-1, side + o, 0, side + 2 * o, side + 2 * o);
    try b.rect(-1, 0, 0, side + 2 * o, o);
    try b.rect(-1, 0, side + o, side + 2 * o, side + 2 * o);
    try b.goals.append(.{ 1, o, o, side + o, side + o, 0 });
    const c = side / 2 + o;
    // A chair pivoting at its centre, so its swept circle is centred on the pivot.
    var w = try W.parse(a, try b.finish(side + 2 * o, side + 2 * o, .{ 0.8, 0.6, 0.4, 0 }, .{ c, c, 0 }));
    defer w.deinit();
    var an = try E.analyse(a, &w);
    defer an.deinit();
    return an.goals[0].now;
}

test "turning on the spot needs the full turning circle" {
    const a = testing.allocator;
    const r = @sqrt(0.4 * 0.4 + 0.3 * 0.3); // 0.5 m
    try testing.expect(try turnInSquare(a, 2 * r + 0.06));
    try testing.expect(!try turnInSquare(a, 2 * r - 0.04));
}

test "a removable obstacle in the doorway: the plan removes it, and the route uses the gap" {
    const a = testing.allocator;
    var b = Builder.init(a);
    defer b.deinit();
    try b.rect(-1, 2.0, 0, 2.1, 1.0);
    try b.rect(-1, 2.0, 2.0, 2.1, 3);
    try b.rect(0, 2.0, 1.0, 2.1, 1.45); // a door leaf, say
    try b.mods.append(.{ 150, 1 }); // swing-clear hinges
    try b.mods.append(.{ 900, 1 }); // a dearer way to do the same
    try b.goals.append(.{ 0, 3.0, 0.5, 3.5, 2.5, 0xFFFF });
    var w = try W.parse(a, try b.finish(4, 3, CHAIR, .{ 0.8, 1.5, 0 }));
    defer w.deinit();
    var an = try E.analyse(a, &w);
    defer an.deinit();
    try testing.expect(!an.goals[0].now and an.goals[0].possible);
    try testing.expectEqual(@as(f64, 150), an.plan.cost);
    try testing.expectEqual(@as(u32, 1), an.plan.mods);
    const cl = E.cleared(&w, an.plan.mods);
    const dist = try E.route.dijkstra(a, &w, cl);
    defer a.free(dist);
    const t = E.route.target(&w, dist, cl, w.goals.items[0]) orelse return error.TestUnexpectedResult;
    var p = try E.route.path(a, &w, dist, cl, t);
    defer p.deinit();
    try testing.expect(p.items.len > 40);
    try testing.expectEqual(w.node(0, w.start[0], w.start[1]), p.items[0]);
}

// ---------------------------------------------------------------- against brute force

const Rng = std.Random.DefaultPrng;

fn randomWorld(a: std.mem.Allocator, b: *Builder, rng: std.Random) ![]f64 {
    const wm = 2.4;
    const hm = 2.0;
    // A wall across the middle with three gaps, two of them partly blocked by removable boxes,
    // and boxes scattered in the right half.
    try b.rect(-1, 1.1, 0, 1.2, 0.3);
    try b.rect(-1, 1.1, 0.75, 1.2, 1.05);
    try b.rect(-1, 1.1, 1.5, 1.2, 2.0);
    try b.rect(0, 1.1, 0.3 + rng.float(f64) * 0.2, 1.2, 0.75);
    try b.rect(1, 1.1, 1.05, 1.2, 1.05 + 0.1 + rng.float(f64) * 0.35);
    for (2..6) |k| {
        const x = 1.3 + rng.float(f64) * 0.9;
        const y = rng.float(f64) * 1.8;
        try b.rect(@floatFromInt(k), x, y, x + 0.1 + rng.float(f64) * 0.3, y + 0.1 + rng.float(f64) * 0.3);
    }
    const nm = 3 + rng.uintLessThan(usize, 4);
    for (0..nm) |_| {
        const m: u32 = (rng.int(u32) & 0x3F) | (@as(u32, 1) << @intCast(rng.uintLessThan(u32, 6)));
        try b.mods.append(.{ @floatFromInt(10 + rng.uintLessThan(u32, 200)), @floatFromInt(m) });
    }
    try b.goals.append(.{ 0, 1.9, 0.2, 2.3, 1.8, @floatFromInt(rng.int(u16) | 1) });
    try b.goals.append(.{ 1, 1.3, 0.0, 2.4, 2.0, 0 });
    _ = a;
    return b.finish(wm, hm, .{ 0.5, 0.4, 0.15, 0.01 }, .{ 0.4, 1.0, 0 });
}

test "the search matches brute force over every set of modifications" {
    const a = testing.allocator;
    var prng = Rng.init(20261108);
    const rng = prng.random();
    var interesting: usize = 0;
    for (0..12) |_| {
        var b = Builder.init(a);
        defer b.deinit();
        var w = try W.parse(a, try randomWorld(a, &b, rng));
        defer w.deinit();
        var an = try E.analyse(a, &w);
        defer an.deinit();

        const n_mods = w.mods.items.len;
        const ng = w.goals.items.len;
        var best_each = [_]f64{std.math.inf(f64)} ** 2;
        var best_all = std.math.inf(f64);
        for (0..(@as(usize, 1) << @intCast(n_mods))) |set| {
            var cost: f64 = 0;
            for (0..n_mods) |k| {
                if (set & (@as(usize, 1) << @intCast(k)) != 0) cost += w.mods.items[k].cost;
            }
            const cl = E.cleared(&w, @intCast(set));
            const dist = try E.route.dijkstra(a, &w, cl);
            defer a.free(dist);
            var all = true;
            for (w.goals.items, 0..) |g, gi| {
                const ok = E.route.target(&w, dist, cl, g) != null;
                if (set == 0) try testing.expectEqual(ok, an.goals[gi].now);
                if (ok) best_each[gi] = @min(best_each[gi], cost);
                if (an.goals[gi].possible and !ok) all = false;
            }
            if (all) best_all = @min(best_all, cost);
        }
        for (0..ng) |gi| {
            const g = an.goals[gi];
            try testing.expectEqual(best_each[gi] != std.math.inf(f64), g.possible);
            if (g.possible) try testing.expectApproxEqAbs(best_each[gi], g.options[0].cost, 1e-9);
        }
        try testing.expectApproxEqAbs(best_all, an.plan.cost, 1e-9);
        if (an.plan.cost > 0) interesting += 1;
    }
    try testing.expect(interesting >= 4); // the random worlds really needed modifications
}

test "minimal sets and set cover" {
    const a = testing.allocator;
    var l = std.ArrayList(u32).init(a);
    defer l.deinit();
    try E.mcr.addMinimal(&l, 0b110);
    try E.mcr.addMinimal(&l, 0b111); // a superset: ignored
    try E.mcr.addMinimal(&l, 0b010); // a subset: replaces
    try E.mcr.addMinimal(&l, 0b001);
    try testing.expectEqual(@as(usize, 2), l.items.len);
    const mods = [_]W.Mod{ .{ .cost = 5, .mask = 0b011 }, .{ .cost = 3, .mask = 0b001 }, .{ .cost = 3, .mask = 0b010 }, .{ .cost = 4, .mask = 0b100 } };
    var c = E.mcr.Coverer.init(a, &mods);
    defer c.deinit();
    const x = try c.best(0b011);
    try testing.expectEqual(@as(f64, 5), x.cost);
    const y = try c.best(0b111);
    try testing.expectEqual(@as(f64, 9), y.cost);
    const z = try c.best(1 << 9);
    try testing.expect(z.cost == E.mcr.INF);
}
