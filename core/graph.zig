//! Moves between poses, and the configuration space squeezed into regions.
//!
//! The chair can drive forwards or backwards one lattice step along its heading, or turn on the
//! spot to the next heading (through a rotation node, whose mask is the swept area). Poses that
//! touch exactly the same obstacles and are connected by moves form one region; the minimum
//! constraint removal search then runs on the much smaller graph of regions.

const std = @import("std");
const W = @import("world.zig");

pub const NONE: u32 = std.math.maxInt(u32);

/// Calls `f(ctx, a, b)` once for every move between two non-permanent nodes (each undirected
/// move once).
pub fn eachEdge(w: *const W.World, ctx: anytype, comptime f: fn (@TypeOf(ctx), usize, usize) void) void {
    for (0..W.NH) |h| {
        const d = W.DIRS[h];
        for (0..w.ny) |j| for (0..w.nx) |i| {
            const a = w.node(h, i, j);
            if (w.mask[a] & W.PERM != 0) continue;
            const ii = @as(i64, @intCast(i)) + d[0];
            const jj = @as(i64, @intCast(j)) + d[1];
            if (ii >= 0 and jj >= 0 and ii < w.nx and jj < w.ny) {
                const b = w.node(h, @intCast(ii), @intCast(jj));
                if (w.mask[b] & W.PERM == 0) f(ctx, a, b);
            }
            const r = w.node(W.NH + h, i, j); // turn h -> h+1
            if (w.mask[r] & W.PERM == 0) {
                f(ctx, a, r);
                const b = w.node((h + 1) % W.NH, i, j);
                if (w.mask[b] & W.PERM == 0) f(ctx, r, b);
            }
        };
    }
}

pub const Regions = struct {
    /// Region of each node, NONE where permanently blocked.
    comp: []u32,
    /// Obstacles every pose in the region touches.
    cmask: []u32,
    /// Neighbouring regions, compressed sparse rows.
    start: []u32,
    adj: []u32,
    alloc: std.mem.Allocator,

    pub fn deinit(r: *Regions) void {
        r.alloc.free(r.comp);
        r.alloc.free(r.cmask);
        r.alloc.free(r.start);
        r.alloc.free(r.adj);
    }
    pub fn count(r: *const Regions) usize {
        return r.cmask.len;
    }
    pub fn neighbours(r: *const Regions, c: u32) []const u32 {
        return r.adj[r.start[c]..r.start[c + 1]];
    }
};

fn find(p: []u32, x0: u32) u32 {
    var x = x0;
    while (p[x] != x) {
        p[x] = p[p[x]];
        x = p[x];
    }
    return x;
}

const Uf = struct {
    p: []u32,
    w: *const W.World,
};
fn unite(u: *Uf, a: usize, b: usize) void {
    if (u.w.mask[a] != u.w.mask[b]) return;
    const ra = find(u.p, @intCast(a));
    const rb = find(u.p, @intCast(b));
    if (ra != rb) u.p[@max(ra, rb)] = @min(ra, rb);
}

const Pairs = struct {
    list: std.ArrayList(u64),
    comp: []const u32,
    last: u64 = 0,
    failed: bool = false,
};
fn pair(p: *Pairs, a: usize, b: usize) void {
    const ca = p.comp[a];
    const cb = p.comp[b];
    if (ca == cb) return;
    const key = (@as(u64, @min(ca, cb)) << 32) | @max(ca, cb);
    if (key == p.last) return;
    p.last = key;
    p.list.append(key) catch {
        p.failed = true;
    };
}

fn lessU64(_: void, a: u64, b: u64) bool {
    return a < b;
}

pub fn regions(alloc: std.mem.Allocator, w: *const W.World) W.Error!Regions {
    const n = w.nodes();
    const comp = try alloc.alloc(u32, n);
    errdefer alloc.free(comp);
    for (comp, 0..) |*c, k| c.* = @intCast(k);
    var uf = Uf{ .p = comp, .w = w };
    eachEdge(w, &uf, unite);

    // Point every node straight at its root (the smallest node in its set), then number the
    // roots in order. Roots come before their members, so one ascending pass does it: a root's
    // slot temporarily holds NONE - 1 - its number.
    for (0..n) |k| comp[k] = find(comp, @intCast(k));
    var count: u32 = 0;
    for (0..n) |k| {
        if (w.mask[k] & W.PERM != 0) {
            comp[k] = NONE;
        } else if (comp[k] == k) {
            comp[k] = NONE - 1 - count;
            count += 1;
        } else {
            comp[k] = comp[comp[k]];
        }
    }
    const cmask = try alloc.alloc(u32, count);
    errdefer alloc.free(cmask);
    for (0..n) |k| {
        if (comp[k] == NONE) continue;
        comp[k] = NONE - 1 - comp[k];
        cmask[comp[k]] = w.mask[k];
    }

    var pairs = Pairs{ .list = std.ArrayList(u64).init(alloc), .comp = comp };
    defer pairs.list.deinit();
    eachEdge(w, &pairs, pair);
    if (pairs.failed) return error.OutOfMemory;
    std.mem.sort(u64, pairs.list.items, {}, lessU64);
    var deg = try alloc.alloc(u32, count + 1);
    errdefer alloc.free(deg);
    @memset(deg, 0);
    var prev: u64 = std.math.maxInt(u64);
    var uniq: usize = 0;
    for (pairs.list.items) |key| {
        if (key == prev) continue;
        prev = key;
        pairs.list.items[uniq] = key;
        uniq += 1;
        deg[@intCast(key >> 32)] += 1;
        deg[@intCast(key & 0xFFFF_FFFF)] += 1;
    }
    // prefix sums -> start offsets
    var acc: u32 = 0;
    for (deg) |*d| {
        const v = d.*;
        d.* = acc;
        acc += v;
    }
    const adj = try alloc.alloc(u32, acc);
    errdefer alloc.free(adj);
    const fillp = try alloc.alloc(u32, count);
    defer alloc.free(fillp);
    @memcpy(fillp, deg[0..count]);
    for (pairs.list.items[0..uniq]) |key| {
        const a: u32 = @intCast(key >> 32);
        const b: u32 = @intCast(key & 0xFFFF_FFFF);
        adj[fillp[a]] = b;
        fillp[a] += 1;
        adj[fillp[b]] = a;
        fillp[b] += 1;
    }
    return .{ .comp = comp, .cmask = cmask, .start = deg, .adj = adj, .alloc = alloc };
}
