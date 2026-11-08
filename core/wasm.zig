//! WebAssembly interface. The page writes the world as numbers into the input buffer, calls
//! `analyse`, then reads results from the output buffer. Nothing is imported from the host.

const std = @import("std");
const E = @import("engine.zig");
const W = E.W;

const alloc = std.heap.wasm_allocator;

var input: []f64 = &.{};
var out: std.ArrayList(f64) = std.ArrayList(f64).init(alloc);
var world: ?W.World = null;
var bytes: []u8 = &.{};
var dist: []u32 = &.{};
var dist_for: ?u32 = null;

/// Space for `n` input numbers (at most 200 000).
export fn input_buffer(n: u32) ?[*]f64 {
    if (n == 0 or n > 200_000) return null;
    if (input.len > 0) alloc.free(input);
    input = alloc.alloc(f64, n) catch return null;
    return input.ptr;
}

export fn out_ptr() [*]f64 {
    return out.items.ptr;
}
export fn out_len() u32 {
    return @intCast(out.items.len);
}
export fn grid_nx() u32 {
    return if (world) |w| @intCast(w.nx) else 0;
}
export fn grid_ny() u32 {
    return if (world) |w| @intCast(w.ny) else 0;
}

fn reset() void {
    if (world) |*w| w.deinit();
    world = null;
    if (dist.len > 0) alloc.free(dist);
    dist = &.{};
    dist_for = null;
    out.clearRetainingCapacity();
}

/// 0 done; 1 bad input; 2 too complex; 3 out of memory.
export fn analyse() i32 {
    reset();
    world = W.parse(alloc, input) catch |e| return code(e);
    const w = &world.?;
    var an = E.analyse(alloc, w) catch |e| return code(e);
    defer an.deinit();
    write(w, &an) catch return 3;
    return 0;
}

fn code(e: anyerror) i32 {
    return switch (e) {
        error.BadInput => 1,
        error.TooComplex => 2,
        else => 3,
    };
}

fn write(w: *const W.World, an: *const E.Analysis) !void {
    const p = an.plan;
    try out.appendSlice(&.{
        @floatFromInt(w.goals.items.len),
        @floatFromInt(an.regions),
        @floatFromInt(an.labels),
        if (p.cost == E.mcr.INF) -1 else p.cost,
        @floatFromInt(p.mods),
        if (p.exact) 1 else 0,
    });
    for (an.goals) |g| {
        // Up to three options with different modifications.
        var shown: [3]E.mcr.Option = undefined;
        var k: usize = 0;
        for (g.options) |o| {
            if (k == 3) break;
            var dup = false;
            for (shown[0..k]) |s| dup = dup or s.mods == o.mods;
            if (dup) continue;
            shown[k] = o;
            k += 1;
        }
        try out.appendSlice(&.{ if (g.now) 1 else 0, if (g.possible) 1 else 0, @floatFromInt(k) });
        for (shown[0..k]) |o| try out.appendSlice(&.{ o.cost, @floatFromInt(o.mods), @floatFromInt(o.obstacles) });
    }
}

fn distances(mods: u32) ?u32 {
    const w = &(world orelse return null);
    const cl = E.cleared(w, mods);
    if (dist_for == null or dist_for.? != mods) {
        if (dist.len > 0) alloc.free(dist);
        dist = &.{};
        dist_for = null;
        dist = E.route.dijkstra(alloc, w, cl) catch return null;
        dist_for = mods;
    }
    return cl;
}

/// The route to goal `g` with modifications `mods`, as (x, y, angle) triples in the output
/// buffer. Returns the number of poses, 0 if the goal can't be reached, -1 on error.
export fn route(mods: u32, g: u32) i32 {
    const cl = distances(mods) orelse return -1;
    const w = &world.?;
    if (g >= w.goals.items.len) return -1;
    out.clearRetainingCapacity();
    const t = E.route.target(w, dist, cl, w.goals.items[g]) orelse return 0;
    var p = E.route.path(alloc, w, dist, cl, t) catch return -1;
    defer p.deinit();
    var n: i32 = 0;
    for (p.items) |node| {
        const q = w.unpack(node);
        if (q[2] >= W.NH) continue;
        const c = W.World.centre(q[0], q[1]);
        out.appendSlice(&.{ c.x, c.y, W.angle(q[2]) }) catch return -1;
        n += 1;
    }
    return n;
}

fn grid() ?[]u8 {
    const w = &(world orelse return null);
    const n = w.nx * w.ny;
    if (bytes.len != n) {
        if (bytes.len > 0) alloc.free(bytes);
        bytes = &.{};
        bytes = alloc.alloc(u8, n) catch return null;
    }
    return bytes;
}

/// Floor map with modifications `mods`: 0 out of reach, 1 reachable, 2 can turn round.
export fn reach(mods: u32) ?[*]u8 {
    const cl = distances(mods) orelse return null;
    const b = grid() orelse return null;
    E.route.reachMap(&world.?, dist, cl, b);
    return b.ptr;
}

/// One heading's slice of configuration space: 0 the pivot can be here, 1 only after removing
/// something, 2 never (layer 0..15 headings, 16..31 turning).
export fn slice(layer: u32) ?[*]u8 {
    if (layer >= W.LAYERS) return null;
    const w = &(world orelse return null);
    const b = grid() orelse return null;
    for (0..w.ny) |j| for (0..w.nx) |i| {
        const m = w.mask[w.node(layer, i, j)];
        b[j * w.nx + i] = if (m & W.PERM != 0) 2 else if (m != 0) 1 else 0;
    };
    return b.ptr;
}
