import type { GcdEntry, Lang, PrepullAbility, Project, WeaveEntry } from "../types";
import { actionMap } from "./actions";
import { repertoireGains } from "./haste";
import { isGcd, planTimeline, round2 } from "./timing";

const CURRENT_KEY = "ffxiv-timeline-v1";
const LIBRARY_KEY = "ffxiv-timeline-library-v1";
const RECENT_KEY = "ffxiv-timeline-recent-v1";
const WORKSPACE_KEY = "ffxiv-timeline-workspace-v2";

export type TimelineFile = {
  kind: "ffxiv-timeline";
  version: 1;
  timeline: Project;
};

export type LibraryFile = {
  kind: "ffxiv-timeline-library";
  version: 1;
  timelines: Project[];
};

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function projects(raw: unknown): Project[] {
  return Array.isArray(raw) ? raw.map(item => normalizeProject(item)).filter((p): p is Project => p !== null) : [];
}

/** Most recently opened first. The active timeline and its edits are one atomic write. */
export function loadWorkspace(fallback: () => Project): Project[] {
  const saved = projects(read(WORKSPACE_KEY));
  if (saved.length) return saved;
  const library = projects(read(LIBRARY_KEY));
  const draft = normalizeProject(read(CURRENT_KEY));
  if (!draft) return library.length ? library : [fallback()];
  // The old job switch reused the same ID even when the two jobs differed.
  if (library.some(p => p.id === draft.id && p.jobId !== draft.jobId)) draft.id = crypto.randomUUID();
  return withActive(library, draft);
}

export function saveWorkspace(library: Project[]) {
  localStorage.setItem(WORKSPACE_KEY, JSON.stringify(library));
}

export function withActive(library: Project[], project: Project) {
  return [project, ...library.filter(item => item.id !== project.id)];
}

export async function importDesktopDrafts() {
  const marker = "ffxiv-timeline-desktop-v1-imported";
  if (!window.timelineDesktop || localStorage.getItem(marker)) return;
  const stores = await window.timelineDesktop.legacyDrafts();
  if (stores.length) {
    const result = projects(read(WORKSPACE_KEY));
    const jobsById = new Map(result.map(p => [p.id, p.jobId]));
    const seen = new Set(result.map(p => p.id + "/" + p.jobId));
    // Stores are newest first. Prefer the active draft to the manual library copy.
    for (const store of stores) {
      for (const p of projects([store.draft, ...(Array.isArray(store.library) ? store.library : [])])) {
        const key = p.id + "/" + p.jobId;
        if (seen.has(key)) continue;
        seen.add(key);
        if (jobsById.has(p.id)) p.id = crypto.randomUUID();
        jobsById.set(p.id, p.jobId);
        result.push(p);
      }
    }
    if (result.length) saveWorkspace(result);
  }
  localStorage.setItem(marker, "1");
}

export function mergeLibrary(library: Project[], incoming: unknown[]) {
  const byId = new Map(library.map((item) => [item.id, item]));
  let added = 0;
  for (const raw of incoming) {
    const existing = raw && typeof raw === "object" && "id" in raw && typeof raw.id === "string" ? byId.get(raw.id) : undefined;
    const project = normalizeProject(raw, existing);
    if (!project) continue;
    if (!byId.has(project.id)) added += 1;
    byId.set(project.id, project);
  }
  const next = [...byId.values()];
  return { library: next, added, total: next.length };
}

export function timelineFile(project: Project): TimelineFile {
  return { kind: "ffxiv-timeline", version: 1, timeline: project };
}

export function libraryFile(timelines: Project[]): LibraryFile {
  return { kind: "ffxiv-timeline-library", version: 1, timelines };
}

export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.replace(/[\\/:*?"<>|]/g, "_");
  link.click();
  URL.revokeObjectURL(url);
}

function timestamp(value: unknown) {
  return typeof value === "number" && Number.isFinite(new Date(value).getTime()) ? value : null;
}

export function normalizeProject(raw: unknown, existing?: Project): Project | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<Project>;
  if (typeof value.jobId !== "string" || !Array.isArray(value.entries)) return null;
  const lang: Lang = value.lang === "en" ? "en" : "cn";
  const entries = value.entries.map(normalizeEntry).filter((item): item is GcdEntry => item !== null);
  const prepulls = Array.isArray(value.prepulls) ? value.prepulls.map(normalizePrepull).filter((item) => item !== null) : [];
  return migrateActionSlots({
    id: typeof value.id === "string" && value.id ? value.id : crypto.randomUUID(),
    title: typeof value.title === "string" ? value.title : "未命名",
    createdAt: timestamp(value.createdAt) ?? existing?.createdAt ?? null,
    updatedAt: timestamp(value.updatedAt) ?? existing?.updatedAt ?? null,
    favorite: typeof value.favorite === "boolean" ? value.favorite : existing?.favorite ?? false,
    jobId: value.jobId,
    level: clamp(value.level, 1, 100, 100),
    patch: typeof value.patch === "string" && value.patch && value.patch !== "Dawntrail Patch 7.5" ? value.patch : "金曦之遗辉 7.5",
    weaponGcd: clamp(value.weaponGcd, 1.2, 4, 2.5),
    spellGcd: clamp(value.spellGcd, 1.2, 8, 2.5),
    linkSpellGcd: value.linkSpellGcd !== false,
    weaveLock: clamp(value.weaveLock, 0.4, 1.5, 0.7),
    lang,
    entries, prepulls,
  });
}

/** Rehome actions from older skill tables without dropping their IDs, alternatives or attached abilities. */
function migrateActionSlots(project: Project): Project {
  const actions = actionMap(project.jobId);
  const gcd = (id: string) => {
    const action = actions.get(id);
    return action && isGcd(action);
  };
  const misplaced = project.entries.some(e => gcd(e.actionId) === false || e.weaves.some(w => gcd(w.actionId)));
  if (!misplaced && !project.prepulls.some(w => gcd(w.actionId))) return project;

  function promote({ id, actionId, alts, buffSeconds }: WeaveEntry, prepull: boolean, lead: number | null): GcdEntry {
    return { id, actionId, alts, buffSeconds, prepull, lead, instant: false, weaves: [] };
  }
  const entries: GcdEntry[] = [];
  const prepulls = project.prepulls.filter(w => !gcd(w.actionId));
  const early = project.prepulls.filter(w => gcd(w.actionId)).map(w => promote(w, true, w.lead));
  const original = early.length ? [
    ...[...project.entries.filter(e => e.prepull), ...early].sort((a, b) => (b.lead ?? 0) - (a.lead ?? 0)),
    ...project.entries.filter(e => !e.prepull),
  ] : project.entries;

  // An ability before the first GCD has no parent. Anchor that run to the pull
  // or to the first precast, retaining any explicitly edited prepull times.
  type OpeningAbility = { weave: WeaveEntry; lead: number | null; prepull: boolean };
  const openings: { skills: OpeningAbility[]; before?: GcdEntry }[] = [];
  let opening: OpeningAbility[] = [];
  const addGcd = (entry: GcdEntry) => {
    if (opening.length) openings.push({ skills: opening, before: entry });
    opening = [];
    entries.push(entry);
    return entry;
  };
  const lockOf = (id: string) => {
    const action = actions.get(id);
    return action?.pet ? 0 : action?.animationLock || project.weaveLock;
  };
  for (const entry of original) {
    let parent = entries.at(-1);
    if (gcd(entry.actionId) !== false) {
      parent = addGcd({ ...entry, weaves: [] });
    } else {
      const { id, actionId, alts, buffSeconds } = entry;
      const weave = { id, actionId, alts, buffSeconds };
      if (opening.length || parent?.prepull !== entry.prepull || (entry.prepull && entry.lead != null)) parent = undefined;
      if (parent) parent.weaves.push(weave);
      else opening.push({ weave, lead: entry.prepull ? entry.lead : null, prepull: entry.prepull });
    }
    let nextOffset = lockOf(entry.actionId);
    for (const w of entry.weaves) {
      if (gcd(w.actionId)) {
        parent = addGcd(promote(w, entry.prepull, null));
      } else if (parent) {
        // Slot and offset belonged to the former parent GCD.
        parent.weaves.push(parent.id === entry.id ? w : { ...w, slot: undefined, offset: undefined });
      } else {
        const offset = Math.max(nextOffset, w.offset ?? 0);
        opening.push({ weave: w, prepull: entry.prepull, lead: entry.prepull && entry.lead != null ? entry.lead - offset : null });
        nextOffset = offset + lockOf(w.actionId);
      }
    }
  }
  if (opening.length) openings.push({ skills: opening });
  const precastTimes = new Map<string, number>();
  if (openings.some(group => group.before?.prepull)) {
    const plan = planTimeline(entries, actions, project.weaponGcd, project.linkSpellGcd ? project.weaponGcd : project.spellGcd,
      project.weaveLock, action => action.cn, prepulls, project.level);
    for (const item of plan.gcds) precastTimes.set(item.entry.id, -item.time);
  }
  for (const { skills, before } of openings) {
    let nextLead = before?.prepull ? precastTimes.get(before.id) : undefined;
    const standalone = new Array<PrepullAbility>(skills.length);
    for (let i = skills.length - 1; i >= 0; i--) {
      const { weave, lead, prepull } = skills[i];
      const lock = lockOf(weave.actionId);
      const automaticLead: number = nextLead == null ? (prepull ? lock : 0) : nextLead + lock;
      nextLead = clamp(round2(lead ?? automaticLead), 0, 30, 0);
      const { id, actionId, alts, buffSeconds, repertoire } = weave;
      standalone[i] = { id, actionId, alts, buffSeconds, repertoire, lead: nextLead };
    }
    prepulls.push(...standalone);
  }
  return { ...project, entries, prepulls };
}

export function loadRecent(jobId: string) {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "{}") as Record<string, unknown>;
    const list = parsed[jobId];
    if (!Array.isArray(list)) return [];
    return list.filter((id): id is string => typeof id === "string").slice(0, 10);
  } catch {
    return [];
  }
}

export function rememberRecent(jobId: string, actionId: string) {
  const all = readRecentMap();
  const next = [actionId, ...(all[jobId] ?? []).filter((id) => id !== actionId)].slice(0, 10);
  all[jobId] = next;
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(all)); } catch { /* Editing still works if storage is full. */ }
  return next;
}

function readRecentMap() {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "{}") as Record<string, unknown>;
    const out: Record<string, string[]> = {};
    for (const [jobId, list] of Object.entries(parsed)) {
      if (Array.isArray(list)) out[jobId] = list.filter((id): id is string => typeof id === "string");
    }
    return out;
  } catch {
    return {};
  }
}

function normalizePrepull(raw: unknown): PrepullAbility | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<PrepullAbility>;
  if (typeof value.id !== "string" || typeof value.actionId !== "string" || !value.actionId) return null;
  const buff = value.buffSeconds;
  return {
    id: value.id,
    actionId: value.actionId,
    lead: clamp(value.lead, 0, 30, 0.7),
    repertoire: value.repertoire ? repertoireGains(value.repertoire) : undefined,
    alts: stringList(value.alts),
    buffSeconds: typeof buff === "number" && Number.isFinite(buff) ? clamp(buff, 0, 120, 0) : null,
  };
}

function normalizeEntry(raw: GcdEntry): GcdEntry | null {
  if (!raw || typeof raw.id !== "string" || typeof raw.actionId !== "string") return null;
  return {
    ...raw,
    pullDelay: typeof raw.pullDelay === "number" && Number.isFinite(raw.pullDelay) && raw.pullDelay > 0 ? raw.pullDelay : undefined,
    alts: stringList(raw.alts),
    weaves: (Array.isArray(raw.weaves) ? raw.weaves : [])
      .filter(w => w && typeof w.id === "string" && typeof w.actionId === "string")
      .map(w => ({ ...w, alts: stringList(w.alts), offset: Number.isFinite(w.offset) ? Math.max(0, w.offset!) : undefined })),
  };
}

function stringList(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.filter((id): id is string => typeof id === "string");
}

function clamp(value: unknown, min: number, max: number, fallback: number) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
