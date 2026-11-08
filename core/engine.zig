//! The whole analysis: regions, labels, each goal's options, and the cheapest joint plan.

const std = @import("std");
pub const W = @import("world.zig");
pub const G = @import("graph.zig");
pub const mcr = @import("mcr.zig");
pub const route = @import("route.zig");
pub const geom = @import("geom.zig");

pub const GoalResult = struct {
    /// Achievable with no modifications.
    now: bool,
    /// Achievable with some allowed modifications.
    possible: bool,
    /// Ways to achieve it, cheapest first (all minimal obstacle sets that can be cleared).
    options: []mcr.Option,
};

pub const Analysis = struct {
    goals: []GoalResult,
    plan: mcr.Plan,
    regions: usize,
    labels: usize,
    alloc: std.mem.Allocator,

    pub fn deinit(a: *Analysis) void {
        for (a.goals) |g| a.alloc.free(g.options);
        a.alloc.free(a.goals);
    }
};

/// Obstacles cleared by a set of modifications (bit k = modification k).
pub fn cleared(w: *const W.World, mods: u32) u32 {
    var c: u32 = 0;
    for (w.mods.items, 0..) |m, k| {
        if (mods & (@as(u32, 1) << @intCast(k)) != 0) c |= m.mask;
    }
    return c & ~W.PERM;
}

pub fn analyse(alloc: std.mem.Allocator, w: *const W.World) !Analysis {
    var r = try G.regions(alloc, w);
    defer r.deinit();
    var l = try mcr.search(alloc, w, &r);
    defer l.deinit();
    var cov = mcr.Coverer.init(alloc, w.mods.items);
    defer cov.deinit();

    const goals = try alloc.alloc(GoalResult, w.goals.items.len);
    var done: usize = 0;
    errdefer {
        for (goals[0..done]) |g| alloc.free(g.options);
        alloc.free(goals);
    }
    var trimmed = false;
    for (w.goals.items, 0..) |g, k| {
        var sets = try mcr.goalSets(alloc, w, &r, &l, g);
        defer sets.deinit();
        var opts = try mcr.options(alloc, &cov, sets.items);
        const owned = try opts.toOwnedSlice();
        var now = false;
        for (sets.items) |s| now = now or s == 0;
        goals[k] = .{ .now = now, .possible = owned.len > 0, .options = owned };
        done += 1;
        if (owned.len > mcr.MAX_OPTIONS) trimmed = true;
    }
    // Joint plan over the goals that can be achieved at all.
    var lists = std.ArrayList([]const mcr.Option).init(alloc);
    defer lists.deinit();
    for (goals) |g| {
        if (g.possible) try lists.append(g.options[0..@min(g.options.len, mcr.MAX_OPTIONS)]);
    }
    const p = try mcr.plan(&cov, lists.items, trimmed);
    return .{ .goals = goals, .plan = p, .regions = r.count(), .labels = l.items.items.len, .alloc = alloc };
}
