// SPDX-License-Identifier: SUL-1.0
/**
 * C37-ENFORCE-PARALLEL-FULL-SPLIT & C37-ENFORCE-PARALLEL-FIXERS:
 * Cross-runner parallel wave enforcement for split Critic shards and Codex `wait_agent` polling.
 *
 * Ensures that once an admitted split Critic packet (`K >= 2` shards) starts launching shards,
 * the orchestrator cannot block/poll (`wait_agent` on Codex, `manage_task` on Antigravity, or
 * explicit foreground single-shard `run_in_background: false` on Claude) while sibling shards
 * within the parallel Critic tier cap (`DEFAULT_FANOUT_CONFIG.tierCaps.critic`) remain unlaunched.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DEFAULT_FANOUT_CONFIG } from "./fanout-governor.mjs";
import { LEGACY_STATE, NEUTRAL_STATE } from "./project-authority.mjs";
import { readyAndLive } from "./slice-queue.mjs";
import { readSliceQueueSource, sliceQueueLocation } from "./slice-queue-location.mjs";

export const CRITIC_WAVE_LAUNCH_SCHEMA = "pipeline.critic-wave-launches.v1";
export const CODEX_MIN_WAIT_TIMEOUT_MS = 120_000;
export const CODEX_RECOMMENDED_WAIT_TIMEOUT_MS = 240_000;

const PACKET_ID = /^[a-f0-9]{32}$/u;
const SCOPE_MARKER_RE = /\bscope:([a-z][a-z0-9-]*)\b/gu;

export function extractSplitScopeEntryIds(prompts = []) {
  const found = new Set();
  for (const prompt of Array.isArray(prompts) ? prompts : []) {
    if (typeof prompt !== "string") continue;
    for (const match of prompt.matchAll(SCOPE_MARKER_RE)) {
      found.add(match[1]);
    }
  }
  return [...found];
}

function openSplitPackets(commonDir) {
  if (typeof commonDir !== "string" || commonDir === "") return [];
  const root = join(commonDir, "agent-pipeline", "critic-packets");
  let entries;
  try {
    if (!existsSync(root) || !lstatSync(root).isDirectory()) return [];
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  const open = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !PACKET_ID.test(entry.name)) continue;
    const dir = join(root, entry.name);
    try {
      if (existsSync(join(dir, "consumed.json")) || existsSync(join(dir, "released.json")) || existsSync(join(dir, "result.json"))) continue;
      const splitPath = join(dir, "split.json");
      if (!existsSync(splitPath)) continue;
      const split = JSON.parse(readFileSync(splitPath, "utf8"));
      if (!Array.isArray(split?.entries) || split.entries.length < 2) continue;
      let launched = [];
      const wavePath = join(dir, "wave-launched.json");
      if (existsSync(wavePath)) {
        const parsed = JSON.parse(readFileSync(wavePath, "utf8"));
        if (Array.isArray(parsed?.launched)) {
          launched = parsed.launched.filter((id) => typeof id === "string");
        }
      }
      open.push({ packetId: entry.name, dir, wavePath, split, launched: [...new Set(launched)] });
    } catch {
      /* fail open on unreadable transient state */
    }
  }
  return open;
}

/** Record launched `scope:<entryId>` shard IDs for any open split Critic packet under `commonDir`. */
export function recordSplitWaveLaunches({ commonDir, prompts = [] } = {}) {
  const scopeIds = extractSplitScopeEntryIds(prompts);
  if (scopeIds.length === 0) return { recorded: 0 };
  let recorded = 0;
  for (const pkt of openSplitPackets(commonDir)) {
    const validIds = new Set(pkt.split.entries.map((entry) => entry?.id).filter(Boolean));
    const matched = scopeIds.filter((id) => validIds.has(id));
    if (matched.length === 0) continue;
    const merged = [...new Set([...pkt.launched, ...matched])];
    try {
      writeFileSync(pkt.wavePath, `${JSON.stringify({
        schema: CRITIC_WAVE_LAUNCH_SCHEMA,
        packetId: pkt.packetId,
        launched: merged,
      })}\n`, { mode: 0o600 });
      recorded += matched.length;
    } catch {
      /* diagnostic state only */
    }
  }
  return { recorded };
}

/**
 * Evaluate whether an orchestrator wait/poll call violates an incomplete parallel Critic wave.
 * Returns `{ ok: true }` or `{ ok: false, code: "FANOUT-WAVE-INCOMPLETE", reason }`.
 */
export function evaluateParallelWaveGate({ commonDir, maxWave = DEFAULT_FANOUT_CONFIG.tierCaps.critic ?? 6 } = {}) {
  const cap = Number.isSafeInteger(maxWave) && maxWave > 0 ? maxWave : 6;
  for (const pkt of openSplitPackets(commonDir)) {
    const allIds = pkt.split.entries.map((entry) => entry?.id).filter((id) => typeof id === "string");
    const launchedSet = new Set(pkt.launched.filter((id) => allIds.includes(id)));
    if (launchedSet.size === 0) continue;
    const waveTarget = Math.min(allIds.length, cap);
    if (launchedSet.size >= waveTarget) continue;
    const unlaunched = allIds.filter((id) => !launchedSet.has(id));
    if (unlaunched.length === 0) continue;
    const folder = `${String(pkt.split.base ?? "").slice(0, 12)}-${String(pkt.split.candidate ?? "").slice(0, 12)}`;
    const briefings = unlaunched.slice(0, 6).map((id) => `scratch/critic-briefing/${folder}/critic-${id}.briefing.md`);
    return {
      ok: false,
      code: "FANOUT-WAVE-INCOMPLETE",
      packetId: pkt.packetId,
      launched: [...launchedSet],
      unlaunched,
      reason: `FANOUT-WAVE-INCOMPLETE: split Critic packet ${pkt.packetId} has ${allIds.length} parallel shards (launched ${launchedSet.size}/${waveTarget}: ${[...launchedSet].join(", ")}; still unlaunched: ${unlaunched.join(", ")}). Do not wait or poll after launching a single shard: dispatch the remaining ready Critic briefing(s) (${briefings.join(", ")}) in parallel first, then wait for the wave together.`,
    };
  }
  return { ok: true };
}

/**
 * Refuse an explicit foreground single-shard Critic call (`run_in_background: false`) on Claude when
 * the open split packet has >= 2 shards that belong in a parallel wave.
 */
export function evaluateForegroundSplitShard({ commonDir, prompts = [], runInBackground } = {}) {
  if (runInBackground !== false) return { ok: true };
  const scopeIds = extractSplitScopeEntryIds(prompts);
  if (scopeIds.length !== 1) return { ok: true };
  for (const pkt of openSplitPackets(commonDir)) {
    const allIds = pkt.split.entries.map((entry) => entry?.id).filter(Boolean);
    if (allIds.length >= 2 && allIds.includes(scopeIds[0])) {
      return {
        ok: false,
        code: "FANOUT-WAVE-INCOMPLETE",
        reason: `FANOUT-WAVE-INCOMPLETE: split Critic packet ${pkt.packetId} has ${allIds.length} shards (${allIds.join(", ")}) and shard ${scopeIds[0]} was called with run_in_background: false, which serializes the wave. Launch all shards in one parallel tool-call batch or pass run_in_background: true.`,
      };
    }
  }
  return { ok: true };
}

/**
 * Enforce Codex `wait_agent` minimum polling timeout (`CODEX-WAIT-TIMEOUT-TOO-SHORT`) so workers are not
 * interrupted by 20-30s micro-polls.
 */
export function evaluateCodexWaitTimeout(toolInput = {}, options = {}) {
  const raw = toolInput?.timeout_ms;
  const requireExplicit = options?.requireExplicit === true
    || (Number.isSafeInteger(options?.activeWorkers) && options.activeWorkers > 0);
  if (raw === undefined || raw === null) {
    if (!requireExplicit) return { ok: true };
    const countLabel = Number.isSafeInteger(options?.activeWorkers) && options.activeWorkers > 0
      ? `${options.activeWorkers} bound worker(s)` : "bound worker(s)";
    return {
      ok: false,
      code: "CODEX-WAIT-TIMEOUT-TOO-SHORT",
      reason: `CODEX-WAIT-TIMEOUT-TOO-SHORT: wait_agent omitted timeout_ms while ${countLabel} are running (Codex defaults to 30s and causes repeated micro-polling turns). Repair: pass timeout_ms: ${CODEX_RECOMMENDED_WAIT_TIMEOUT_MS} (>= ${CODEX_MIN_WAIT_TIMEOUT_MS}).`,
    };
  }
  const ms = Number(raw);
  if (!Number.isFinite(ms) || ms < CODEX_MIN_WAIT_TIMEOUT_MS) {
    return {
      ok: false,
      code: "CODEX-WAIT-TIMEOUT-TOO-SHORT",
      reason: `CODEX-WAIT-TIMEOUT-TOO-SHORT: wait_agent timeout_ms=${JSON.stringify(raw)} is below the ${CODEX_MIN_WAIT_TIMEOUT_MS}ms floor and causes repeated micro-polling turns. Repair: launch all ready parallel workers first, then call wait_agent with timeout_ms: ${CODEX_RECOMMENDED_WAIT_TIMEOUT_MS} (>= ${CODEX_MIN_WAIT_TIMEOUT_MS}).`,
    };
  }
  return { ok: true };
}

/** Count currently live bound Codex Goldfish and Critic workers under `commonDir` / `projectRoot`. */
export function countActiveCodexWorkers({ projectRoot = "", commonDir } = {}) {
  if (typeof commonDir !== "string" || commonDir === "") return 0;
  let count = 0;
  const hostDir = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
  try {
    if (existsSync(hostDir) && lstatSync(hostDir).isDirectory()) {
      for (const name of readdirSync(hostDir)) {
        if (!/^agent-codex-[a-f0-9]{16,64}\.json$/u.test(name)) continue;
        try {
          const parsed = JSON.parse(readFileSync(join(hostDir, name), "utf8"));
          if (parsed?.verification?.status === "terminal" || parsed?.terminal === true) continue;
          if (typeof parsed?.pendingSha256 === "string" && existsSync(join(hostDir, `authority-terminal-${parsed.pendingSha256}.json`))) continue;
          const dispatchId = parsed?.binding?.dispatchId ?? parsed?.dispatchId ?? null;
          if (typeof projectRoot === "string" && projectRoot !== "" && typeof dispatchId === "string" && dispatchId !== ""
            && existsSync(join(projectRoot, "evidence", `dispatch-record-${dispatchId}.json`))) continue;
          count += 1;
        } catch { /* ignore unreadable transient descriptor */ }
      }
    }
  } catch { /* ignore */ }
  const packetsRoot = join(commonDir, "agent-pipeline", "critic-packets");
  try {
    if (existsSync(packetsRoot) && lstatSync(packetsRoot).isDirectory()) {
      for (const entry of readdirSync(packetsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || !PACKET_ID.test(entry.name)) continue;
        const dir = join(packetsRoot, entry.name);
        if (existsSync(join(dir, "consumed.json")) || existsSync(join(dir, "released.json"))
          || existsSync(join(dir, "result.json")) || existsSync(join(dir, "source-return.json"))) continue;
        if (!existsSync(join(dir, "session-admission.json")) && !existsSync(join(dir, "wave-launched.json"))) continue;
        try {
          const pktPath = join(dir, "packet.json");
          if (existsSync(pktPath)) {
            const runner = JSON.parse(readFileSync(pktPath, "utf8"))?.route?.runner;
            if (typeof runner === "string" && runner !== "codex") continue;
          }
        } catch { /* ignore */ }
        count += 1;
      }
    }
  } catch { /* ignore */ }
  return count;
}

function readActiveImplementationPlan(projectRoot) {
  for (const rel of [NEUTRAL_STATE, LEGACY_STATE]) {
    const abs = join(projectRoot, rel);
    if (!existsSync(abs)) continue;
    try {
      const parsed = JSON.parse(readFileSync(abs, "utf8"));
      const phase = parsed?.activeFeature?.phase ?? parsed?.phase ?? null;
      const planPath = parsed?.activeFeature?.planPath ?? null;
      if (phase === "implementation" && typeof planPath === "string" && planPath.trim() !== "") {
        return { featureId: parsed?.activeFeature?.id ?? null, planPath };
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

function readLiveCodexGoldfishSliceIds(projectRoot, commonDir) {
  if (typeof commonDir !== "string" || commonDir === "") return [];
  const hostDir = join(commonDir, "agent-pipeline", "run", "native-goldfish-host-commit");
  let entries;
  try {
    if (!existsSync(hostDir) || !lstatSync(hostDir).isDirectory()) return [];
    entries = readdirSync(hostDir);
  } catch {
    return [];
  }
  const live = new Set();
  for (const name of entries) {
    if (!/^agent-codex-[a-f0-9]{16,64}\.json$/u.test(name)) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(hostDir, name), "utf8"));
      if (parsed?.verification?.status === "terminal" || parsed?.terminal === true) continue;
      if (typeof parsed?.pendingSha256 === "string" && existsSync(join(hostDir, `authority-terminal-${parsed.pendingSha256}.json`))) continue;
      const dispatchId = parsed?.binding?.dispatchId ?? parsed?.dispatchId ?? null;
      if (typeof dispatchId === "string" && dispatchId !== "" && existsSync(join(projectRoot, "evidence", `dispatch-record-${dispatchId}.json`))) {
        continue;
      }
      const sliceId = parsed?.binding?.sliceId ?? parsed?.binding?.itemId ?? dispatchId;
      if (typeof sliceId === "string" && sliceId.trim() !== "") live.add(sliceId.trim());
    } catch {
      /* ignore unreadable transient descriptor */
    }
  }
  return [...live];
}

function readDispatchRecordsForWave(projectRoot, planDir) {
  const dirs = [join(projectRoot, "evidence"), join(projectRoot, planDir, "evidence")];
  const records = [];
  for (const dir of dirs) {
    let entries;
    try {
      if (!existsSync(dir) || !lstatSync(dir).isDirectory()) continue;
      entries = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!/^dispatch-record-.+\.json$/u.test(name)) continue;
      try {
        const parsed = JSON.parse(readFileSync(join(dir, name), "utf8"));
        if (parsed && typeof parsed === "object" && typeof parsed.outcome === "string") records.push(parsed);
      } catch {
        /* ignore malformed record */
      }
    }
  }
  return records;
}

/**
 * C43 (Codex parallel wave parity): refuse Codex `wait_agent` while >= 1 Goldfish worker is live
 * and additional independent `ready` slices in the active feature's slice queue remain unlaunched
 * below the parallel wave target. Fails open on Windows (single-lane), outside implementation,
 * when no slice queue exists, or when no Goldfish worker is live.
 */
export function evaluateGoldfishWaveGate({
  projectRoot,
  commonDir,
  platform = process.platform,
  maxWave = DEFAULT_FANOUT_CONFIG.target ?? 4,
  liveSlices = null,
  records = null,
} = {}) {
  if (platform === "win32") return { ok: true };
  if (typeof projectRoot !== "string" || projectRoot === "" || typeof commonDir !== "string" || commonDir === "") return { ok: true };
  const active = readActiveImplementationPlan(projectRoot);
  if (active === null) return { ok: true };
  const planDir = dirname(active.planPath);
  let queue;
  try {
    const loc = sliceQueueLocation({ root: resolve(projectRoot), planDir });
    const src = readSliceQueueSource(loc);
    queue = JSON.parse(src.bytes.toString("utf8"));
  } catch {
    return { ok: true };
  }
  const liveIds = Array.isArray(liveSlices) ? liveSlices : readLiveCodexGoldfishSliceIds(projectRoot, commonDir);
  const cap = Number.isSafeInteger(queue?.limits?.maxConcurrent) && queue.limits.maxConcurrent > 0
    ? Math.min(queue.limits.maxConcurrent, Number.isSafeInteger(maxWave) && maxWave > 0 ? maxWave : 4)
    : (Number.isSafeInteger(maxWave) && maxWave > 0 ? maxWave : 4);
  if (liveIds.length === 0 || liveIds.length >= cap) return { ok: true };

  const dispatchRecords = Array.isArray(records) ? records : readDispatchRecordsForWave(projectRoot, planDir);
  const status = readyAndLive({ queue, live: liveIds, records: dispatchRecords });
  if (!status.valid || status.ready.length === 0) return { ok: true };

  const slots = Math.max(0, cap - liveIds.length);
  const unlaunched = status.ready.slice(0, slots);
  if (unlaunched.length === 0) return { ok: true };

  return {
    ok: false,
    code: "FANOUT-GOLDFISH-WAVE-INCOMPLETE",
    live: liveIds,
    unlaunched,
    reason: `FANOUT-GOLDFISH-WAVE-INCOMPLETE: ${liveIds.length} Goldfish worker(s) running (${liveIds.join(", ")}) while ${status.ready.length} independent ready slice(s) remain unlaunched (${unlaunched.join(", ")}; wave cap ${cap}). Do not call wait_agent after launching a single slice: prepare and spawn the remaining ready sibling slice(s) in parallel first, then wait for the wave together. If a slice must run sequentially, record why first: \`node <plugin-root>/scripts/slice-queue.mjs defer <id> --reason "<why>"\`.`,
  };
}
