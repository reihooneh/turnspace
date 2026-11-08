//! Routes for a given set of modifications: Dijkstra over every pose, with costs that prefer
//! driving forwards, then turning on the spot, then reversing.

const std = @import("std");
const W = @import("world.zig");
const mcr = @import("mcr.zig");

pub const UNREACHED: u32 = std.math.maxInt(u32);

fn fwdCost(h: usize) u32 {
    const d = W.DIRS[h];
    return @intFromFloat(@round(10.0 * @sqrt(@as(f64, @floatFromInt(d[0] * d[0] + d[1] * d[1])))));
}
fn backCost(h: usize) u32 {
    return fwdCost(h) * 3 / 2;
}
/// Half a turn step (pose to rotation node or back).
fn halfTurn(h: usize) u32 {
    const a = W.turnAngles(h);
    return @intFromFloat(@round((a[1] - a[0]) * 70.0));
}

fn free(w: *const W.World, cleared: u32, n: usize) bool {
    return w.mask[n] & ~cleared == 0;
}

const Step = struct { n: usize, cost: u32 };

/// Moves out of node n (or into it, with `into`), to nodes that are free.
fn moves(w: *const W.World, cleared: u32, n: usize, into: bool, out: *[4]Step) usize {
    const p = w.unpack(n);
    const i = p[0];
    const j = p[1];
    var k: usize = 0;
    if (p[2] < W.NH) {
        const h = p[2];
        const d = W.DIRS[h];
        // Driving forwards from a to b along heading h costs fwd; b to a is reversing.
        const sgn: [2]i64 = .{ 1, -1 };
        for (sgn) |s| {
            const ii = @as(i64, @intCast(i)) + s * d[0];
            const jj = @as(i64, @intCast(j)) + s * d[1];
            if (ii < 0 or jj < 0 or ii >= w.nx or jj >= w.ny) continue;
            const m = w.node(h, @intCast(ii), @intCast(jj));
            if (!free(w, cleared, m)) continue;
            const forward = (s == 1) != into;
            out[k] = .{ .n = m, .cost = if (forward) fwdCost(h) else backCost(h) };
            k += 1;
        }
        const hp = (h + W.NH - 1) % W.NH;
        const r1 = w.node(W.NH + h, i, j);
        const r0 = w.node(W.NH + hp, i, j);
        if (free(w, cleared, r1)) {
            out[k] = .{ .n = r1, .cost = halfTurn(h) };
            k += 1;
        }
        if (free(w, cleared, r0)) {
            out[k] = .{ .n = r0, .cost = halfTurn(hp) };
            k += 1;
        }
    } else {
        const h = p[2] - W.NH;
        for ([2]usize{ h, (h + 1) % W.NH }) |hh| {
            const m = w.node(hh, i, j);
            if (free(w, cleared, m)) {
                out[k] = .{ .n = m, .cost = halfTurn(h) };
                k += 1;
            }
        }
    }
    return k;
}

fn lessU64(_: void, a: u64, b: u64) std.math.Order {
    return std.math.order(a, b);
}

/// Cheapest cost from the start to every node, with the obstacles in `cleared` removed.
pub fn dijkstra(alloc: std.mem.Allocator, w: *const W.World, cleared: u32) ![]u32 {
    const dist = try alloc.alloc(u32, w.nodes());
    errdefer alloc.free(dist);
    @memset(dist, UNREACHED);
    const s = w.node(w.start[2], w.start[0], w.start[1]);
    if (!free(w, cleared, s)) return dist;
    var pq = std.PriorityQueue(u64, void, lessU64).init(alloc, {});
    defer pq.deinit();
    dist[s] = 0;
    try pq.add(@as(u64, s));
    var buf: [4]Step = undefined;
    while (pq.count() > 0) {
        const top = pq.remove();
        const d: u32 = @intCast(top >> 32);
        const u: usize = @intCast(top & 0xFFFF_FFFF);
        if (d != dist[u]) continue;
        const k = moves(w, cleared, u, false, &buf);
        for (buf[0..k]) |st| {
            const nd = d + st.cost;
            if (nd < dist[st.n]) {
                dist[st.n] = nd;
                try pq.add((@as(u64, nd) << 32) | st.n);
            }
        }
    }
    return dist;
}

/// The cheapest node that achieves goal g, if any.
pub fn target(w: *const W.World, dist: []const u32, cleared: u32, g: W.Goal) ?usize {
    var best: ?usize = null;
    for (0..w.ny) |j| for (0..w.nx) |i| {
        const c = W.World.centre(i, j);
        if (c.x < g.x0 or c.x > g.x1 or c.y < g.y0 or c.y > g.y1) continue;
        if (g.kind == .turn and mcr.turnMask(w, i, j) & ~cleared != 0) continue;
        for (0..W.NH) |h| {
            if (g.kind == .reach and g.headings & (@as(u16, 1) << @intCast(h)) == 0) continue;
            const n = w.node(h, i, j);
            if (dist[n] == UNREACHED) continue;
            if (best == null or dist[n] < dist[best.?]) best = n;
        }
    };
    return best;
}

/// The route from the start to node t, as nodes (poses and turns).
pub fn path(alloc: std.mem.Allocator, w: *const W.World, dist: []const u32, cleared: u32, t: usize) !std.ArrayList(usize) {
    var out = std.ArrayList(usize).init(alloc);
    errdefer out.deinit();
    var cur = t;
    try out.append(cur);
    var buf: [4]Step = undefined;
    while (dist[cur] != 0) {
        const k = moves(w, cleared, cur, true, &buf);
        var found = false;
        for (buf[0..k]) |st| {
            if (dist[st.n] != UNREACHED and dist[st.n] + st.cost == dist[cur]) {
                cur = st.n;
                found = true;
                break;
            }
        }
        if (!found) return error.Unexpected;
        try out.append(cur);
    }
    std.mem.reverse(usize, out.items);
    return out;
}

/// For each floor cell: 0 the chair's pivot can't get there, 1 it can, 2 it can also turn all
/// the way round there.
pub fn reachMap(w: *const W.World, dist: []const u32, cleared: u32, out: []u8) void {
    for (0..w.ny) |j| for (0..w.nx) |i| {
        var v: u8 = 0;
        for (0..W.NH) |h| {
            if (dist[w.node(h, i, j)] != UNREACHED) v = 1;
        }
        if (v == 1 and mcr.turnMask(w, i, j) & ~cleared == 0) v = 2;
        out[j * w.nx + i] = v;
    };
}
