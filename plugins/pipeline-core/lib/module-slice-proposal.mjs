// SPDX-License-Identifier: SUL-1.0
/**
 * Slices follow modules (candidate 19, M1.4). A pure, read-only proposal: given the modules of an approved architecture design
 * (`id`, `ownedPaths`, `allowedDependencies`), it cuts one implementation slice per module, orders the slices in waves from the
 * dependency edges and BUNDLES modules whose owned paths overlap into one slice (C68 D17), so that no two slices write the same path.
 * It writes no queue, dispatches nothing and decides nothing: the output is the `slice-queue add` arguments a human or the Elephant may
 * run. `lib/slice-queue.mjs` stays the only judge of a queue (its `validateSliceQueue` runs on every `add`).
 *
 * Direction of the edges: a module that may depend on another module (`allowedDependencies`) is implemented after it, so its slice
 * `dependsOn` the slice of the module it depends on.
 *
 * Bundling (C68 D17, PO tile 2026-11-27): modules that would write the same file used to be chained one after the other, which made a
 * long serial critical path. Now every connected group of the overlap relation is ONE slice: the union of the owned paths and the union of
 * the dependencies minus the group's own members. The slice id is `slice-<first module id of the bundle, lexicographically>` (deterministic;
 * `moduleId` keeps that id), `bundledModules` lists the sorted ids and `bundled: [{slice, modules, reason}]` names every bundle with the reason
 * `owned paths overlap`. When bundling makes two proposed slices depend on each other, the members of that cycle are bundled too (strongly
 * connected components of the slice graph are condensed) and `bundled[]` says so. A cycle already in the declared module dependencies stays the
 * refusal MSP-CYCLE. `serialized` stays in the result as an always-empty list (existing readers pin it); nothing is serialized any more.
 *
 * Serial depth: `serialDepth` is the number of waves (the longest dependsOn chain, in slices) and `criticalPath` one longest chain of slice ids
 * (lib/slice-queue-support.mjs `sliceSerialDepth`, the queue's own measure). Both the proposal library and the script never refuse on depth
 * (PO Option A); `scripts/module-slice-proposal.mjs` emits a non-blocking advisory warning (`MSP-SERIAL-DEPTH`) when `serialDepth` exceeds the threshold (`DEFAULT_MAX_SERIAL_DEPTH`, adjusted by `--max-serial-depth`).
 */
import { DEFAULT_MAX_SERIAL_DEPTH, DEFAULT_SHARED_SURFACES, MAX_SERIAL_DEPTH_LIMIT, SERIAL_DEPTH_DEFINITION, normalizeScope, scopesOverlap, serialDepthPlanSha256, sliceSerialDepth } from "./slice-queue.mjs";
import { findBuildArtifactScopeEntries } from "./dispatch-briefing-build.mjs";

export { DEFAULT_MAX_SERIAL_DEPTH, MAX_SERIAL_DEPTH_LIMIT, SERIAL_DEPTH_DEFINITION };
export const MODULE_SLICE_PROPOSAL_SCHEMA = "pipeline.module-slice-proposal.v1";
export const MAX_MODULES = 64;
export const MAX_OWNED_PATHS = 32;
const MODULE_ID = /^[a-z][a-z0-9-]*$/u;
const OVERLAP_REASON = "owned paths overlap";
const CYCLE_REASON = "bundling made the slices depend on each other; the members of the cycle are bundled too";

const refuse = (code, reason, extra = {}) => ({ ok: false, schema: MODULE_SLICE_PROPOSAL_SCHEMA, code, reason, ...extra });

function validate(modules) {
  if (!Array.isArray(modules) || modules.length === 0) return refuse("MSP-INPUT", "modules must be a non-empty array");
  if (modules.length > MAX_MODULES) return refuse("MSP-INPUT", `at most ${MAX_MODULES} modules are supported`);
  const ids = new Set();
  for (const [index, module] of modules.entries()) {
    const where = `modules[${index}]`;
    if (module === null || typeof module !== "object" || Array.isArray(module)) return refuse("MSP-INPUT", `${where} must be an object`);
    if (typeof module.id !== "string" || !MODULE_ID.test(module.id)) return refuse("MSP-INPUT", `${where}.id must match ${MODULE_ID}`);
    if (ids.has(module.id)) return refuse("MSP-INPUT", `duplicate module id ${module.id}`);
    ids.add(module.id);
    if (!Array.isArray(module.ownedPaths) || module.ownedPaths.length === 0 || module.ownedPaths.length > MAX_OWNED_PATHS) {
      return refuse("MSP-INPUT", `${where}.ownedPaths must hold 1 to ${MAX_OWNED_PATHS} paths`);
    }
    for (const scope of module.ownedPaths) {
      const normalized = normalizeScope(scope);
      if (!normalized.ok) return refuse("MSP-INPUT", `${where}.ownedPaths: ${normalized.reason}`);
      // `slice-queue add` splits a repeated flag value on commas; a brace scope would be cut apart there.
      if (typeof scope !== "string" || scope.includes(",")) return refuse("MSP-INPUT", `${where}.ownedPaths: a scope with a comma cannot be passed to slice-queue add`);
    }
    if (module.allowedDependencies !== undefined && !Array.isArray(module.allowedDependencies)) return refuse("MSP-INPUT", `${where}.allowedDependencies must be an array`);
    if (module.releases !== undefined && !Array.isArray(module.releases)) return refuse("MSP-INPUT", `${where}.releases must be an array`);
  }
  for (const module of modules) {
    for (const released of module.releases ?? []) {
      if (!ids.has(released)) return refuse("MSP-INPUT", `module ${module.id} releases unknown module ${String(released).slice(0, 64)}`);
      if (released === module.id) return refuse("MSP-INPUT", `module ${module.id} releases itself`);
    }
    for (const dependency of module.allowedDependencies ?? []) {
      if (!ids.has(dependency)) return refuse("MSP-INPUT", `module ${module.id} depends on unknown module ${String(dependency).slice(0, 64)}`);
      if (dependency === module.id) return refuse("MSP-INPUT", `module ${module.id} depends on itself`);
    }
  }
  return null;
}

function findCycle(edges, ids) {
  const state = new Map();
  const visit = (id, path) => {
    state.set(id, 1);
    for (const next of edges.get(id) ?? []) {
      if (state.get(next) === 1) return [...path.slice(path.indexOf(next)), id].sort();
      if (!state.has(next)) { const found = visit(next, [...path, id]); if (found) return found; }
    }
    state.set(id, 2);
    return null;
  };
  for (const id of ids) if (!state.has(id)) { const found = visit(id, []); if (found) return found; }
  return null;
}

/**
 * Groups the sorted module `ids` into bundles: connected components of the overlap relation, then (for a cycle that bundling created between
 * two groups) the strongly connected components of the group graph merged as well. Returns `Map<module id, group key>` plus the keys of the
 * groups that absorbed a cycle. The module graph is acyclic here (MSP-CYCLE was refused), so every cycle between groups is bundling's own.
 */
function bundleGroups(ids, byId, edges) {
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (id) => { let root = id; while (parent.get(root) !== root) root = parent.get(root); parent.set(id, root); return root; };
  const union = (a, b) => { const [ra, rb] = [find(a), find(b)]; if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb); };
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i + 1; j < ids.length; j += 1) if (scopesOverlap(byId.get(ids[i]).ownedPaths, byId.get(ids[j]).ownedPaths)) union(ids[i], ids[j]);
  }
  const cycleMerged = new Set();
  const groupEdges = () => {
    const graph = new Map();
    for (const id of ids) {
      for (const dependency of edges.get(id)) {
        if (find(id) !== find(dependency)) graph.set(find(id), new Set([...(graph.get(find(id)) ?? []), find(dependency)]));
      }
    }
    return graph;
  };
  const graph = groupEdges();
  const reach = (from) => {
    const seen = new Set();
    const stack = [from];
    while (stack.length > 0) for (const next of graph.get(stack.pop()) ?? []) if (!seen.has(next)) { seen.add(next); stack.push(next); }
    return seen;
  };
  const roots = [...new Set(ids.map(find))];
  const reachable = new Map(roots.map((root) => [root, reach(root)]));
  for (const left of roots) {
    for (const right of roots) {
      if (left < right && reachable.get(left).has(right) && reachable.get(right).has(left)) { union(left, right); cycleMerged.add(left); cycleMerged.add(right); }
    }
  }
  return { find, cycleMerged: new Set([...cycleMerged].map(find)) };
}

/**
 * C75 G R-19 (PO tile: early app shell, no own PO gate): the first integrated, testable path of a greenfield run appeared after eight implementation jobs. The shell is
 * the one slice nothing depends on (the integrating slice); the foundation is the wave-0 slices it needs. The plan is early-shell shaped when the shell needs the foundation
 * plus at most ONE further slice (a thin shell plus one module, reload and an error state, checked by its own acceptance test), so a thin end-to-end path exists right after
 * the foundation. A plan with fewer than three slices, or without exactly one integrating slice, is not judged. This is a notice with its repair, never a refusal.
 */
function earlyShellCheck(slices) {
  const notApplicable = (reason) => ({ applicable: false, reason });
  if (slices.length < 3) return notApplicable("fewer than three slices: there is no module between the foundation and the shell to move");
  const needed = new Set(slices.flatMap((slice) => slice.dependsOn));
  const sinks = slices.filter((slice) => !needed.has(slice.id));
  if (sinks.length !== 1 || sinks[0].dependsOn.length === 0) return notApplicable(`${sinks.length} slices integrate (nothing depends on them): there is no single shell slice to check`);
  const byId = new Map(slices.map((slice) => [slice.id, slice]));
  const seen = new Set();
  const stack = [...sinks[0].dependsOn];
  while (stack.length > 0) { const id = stack.pop(); if (!seen.has(id)) { seen.add(id); stack.push(...byId.get(id).dependsOn); } }
  const before = [...seen].map((id) => byId.get(id)).sort((a, b) => a.wave - b.wave || a.id.localeCompare(b.id));
  const foundation = before.filter((slice) => slice.wave === 0).map((slice) => slice.id);
  const beforeShell = before.filter((slice) => slice.wave > 0).map((slice) => slice.id);
  const shellSlice = sinks[0].id;
  if (beforeShell.length <= 1) return { applicable: true, ok: true, shellSlice, foundation, beforeShell };
  return { applicable: true, ok: false, shellSlice, foundation, beforeShell,
    repair: `the first integrated, testable path is ${shellSlice}, after ${beforeShell.length} slices beyond the foundation (${beforeShell.join(", ")}); cut a thin shell (the shell plus one feature module, with a reload and one error state) that needs only the foundation and that one module, let the other modules attach to it afterwards, and give it its own automatic acceptance test; this is a notice with no PO gate and the plan is not refused` };
}

/**
 * @param {Array<{id: string, ownedPaths: string[], allowedDependencies?: string[], releases?: string[]}>} modules (`releases`: modules this one releases, C72b D1)
 * @param {{doneModules?: string[]}} [options] `doneModules` (C75 G R-23): modules already delivered; their slices are not counted in the serial depth, exactly as the queue does not count a done slice
 * @returns the proposal `{ok: true, serialDepth, criticalPath, serialDepthDefinition, earlyShell, waves, slices, bundled, serialized, warnings, addCommands}` or a refusal `{ok: false, code, reason}`; never throws
 */
export function proposeSlicesFromModules(modules, options = {}) {
  try {
    const invalid = validate(modules);
    if (invalid) return invalid;
    const doneInput = options?.doneModules ?? [];
    if (!Array.isArray(doneInput) || doneInput.some((id) => !modules.some((module) => module.id === id))) return refuse("MSP-INPUT", "doneModules must be an array of module ids of this plan");
    const done = new Set(doneInput);
    const ids = modules.map((module) => module.id).sort();
    const byId = new Map(modules.map((module) => [module.id, module]));
    const edges = new Map(ids.map((id) => [id, new Set(byId.get(id).allowedDependencies ?? [])]));
    // C72b D1 (B6): a module that RELEASES another is implemented before it, the same edge as the released module listing it in `allowedDependencies`.
    for (const module of modules) for (const released of module.releases ?? []) edges.get(released).add(module.id);
    const cycle = findCycle(edges, ids);
    if (cycle) return refuse("MSP-CYCLE", `the module dependencies form a cycle (${cycle.join(", ")}); a cycle cannot be ordered into waves`, { members: cycle });

    // Every connected group of modules that write the same paths is ONE slice (see the header); the slice is named after its first module.
    const { find, cycleMerged } = bundleGroups(ids, byId, edges);
    const members = new Map();
    for (const id of ids) members.set(find(id), [...(members.get(find(id)) ?? []), id]);
    const sliceId = (id) => `slice-${members.get(find(id))[0]}`;
    const groupDependencies = new Map([...members].map(([key, list]) => [key, new Set(list.flatMap((id) => [...edges.get(id)]).filter((dependency) => find(dependency) !== key).map(find))]));

    const wave = new Map();
    const waveOf = (key) => {
      if (wave.has(key)) return wave.get(key);
      let depth = 0;
      for (const dependency of groupDependencies.get(key)) depth = Math.max(depth, waveOf(dependency) + 1);
      wave.set(key, depth);
      return depth;
    };
    const keys = [...members.keys()];
    keys.forEach(waveOf);

    // The queue refuses a title over 300 characters, so a large bundle names the first modules that fit and counts the rest.
    const bundleTitle = (list) => {
      const shown = [];
      let used = 0;
      for (const id of list) {
        if (used + id.length + 2 > 200) break;
        shown.push(id);
        used += id.length + 2;
      }
      return `Implement modules ${shown.join(", ")}${shown.length < list.length ? ` and ${list.length - shown.length} more` : ""}`;
    };
    const slices = keys.map((key) => {
      const list = members.get(key);
      const bundle = list.length > 1;
      return {
        id: sliceId(list[0]),
        moduleId: list[0],
        title: bundle ? bundleTitle(list) : `Implement module ${list[0]}`,
        writeScope: [...new Set(list.flatMap((id) => byId.get(id).ownedPaths))],
        dependsOn: [...groupDependencies.get(key)].map((dependency) => sliceId(members.get(dependency)[0])).sort(),
        wave: wave.get(key),
        ...(bundle ? { bundledModules: [...list], bundleReason: cycleMerged.has(key) ? CYCLE_REASON : OVERLAP_REASON } : {}),
      };
    }).sort((a, b) => a.wave - b.wave || a.id.localeCompare(b.id));
    const bundled = slices.filter((slice) => slice.bundledModules !== undefined).map((slice) => ({ slice: slice.id, modules: slice.bundledModules, reason: slice.bundleReason }));
    const waves = [];
    for (const slice of slices) (waves[slice.wave] ??= []).push(slice.id);
    // R-23: the queue's own measure, fed the same way the queue feeds it: a slice whose modules are all delivered is terminal and not counted.
    const measured = slices.map((slice) => ({ ...slice, terminal: (slice.bundledModules ?? [slice.moduleId]).every((id) => done.has(id)) }));
    const { depth: serialDepth, criticalPath } = sliceSerialDepth(measured);
    // C75 N1 (T-D1): the plan digest a serial-depth approval is bound to, computed from the same rows as the depth (the queue computes it from its own rows the same way).
    const planSha256 = serialDepthPlanSha256(measured);
    const earlyShell = earlyShellCheck(slices);
    const addCommands = slices.map((slice) => ({
      sliceId: slice.id,
      argv: ["add", "--id", slice.id, "--title", slice.title,
        ...slice.writeScope.flatMap((scope) => ["--write-scope", scope]),
        ...(slice.dependsOn.length > 0 ? ["--depends-on", slice.dependsOn.join(",")] : [])],
    }));
    // The queue library refuses a write scope that covers a file only the Elephant writes (a shared surface); say so up front.
    const warnings = [];
    for (const slice of slices) {
      const surface = DEFAULT_SHARED_SURFACES.find((candidate) => scopesOverlap(slice.writeScope, [candidate]));
      if (surface !== undefined) {
        warnings.push({ code: "MSP-SHARED-SURFACE", sliceId: slice.id, surface, message: `the queue refuses the write scope of ${slice.id}: it covers ${surface}, which only the Elephant writes; narrow the owned paths of module ${(slice.bundledModules ?? [slice.moduleId]).join(", ")} or keep that module out of the queue` });
      }
      // GF16-27: warn when a slice mixes generated build outputs (`dist/`, `build/`, `tools/build.*`) alongside module source files.
      const { buildPaths, nonBuildPaths } = findBuildArtifactScopeEntries(slice.writeScope);
      if (buildPaths.length > 0 && nonBuildPaths.length > 0) {
        warnings.push({ code: "MSP-BUILD-ARTIFACT-SCOPE", sliceId: slice.id, buildPaths, message: `slice ${slice.id} mixes generated build output(s) (${buildPaths.join(", ")}) with module source files; parallel module/fix waves will serialize on the shared build output — move build outputs to a dedicated end-of-wave integration slice` });
      }
    }
    return { ok: true, schema: MODULE_SLICE_PROPOSAL_SCHEMA, modules: ids.length, serialDepth, criticalPath, planSha256, serialDepthDefinition: SERIAL_DEPTH_DEFINITION, earlyShell, waves, slices, bundled, serialized: [], warnings, addCommands };
  } catch (error) {
    return refuse("MSP-INTERNAL", `the proposal failed (${error?.name ?? "error"})`);
  }
}
