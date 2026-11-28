import type { GcdEntry, Lang, PrepullAbility, Project } from "../types";
import { repertoireGains } from "./haste";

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
  let entries = value.entries.map(normalizeEntry).filter((item): item is GcdEntry => item !== null);
  let prepulls = Array.isArray(value.prepulls) ? value.prepulls.map(normalizePrepull).filter((item) => item !== null) : [];
  if (value.jobId === "ninja") {
    // Older files put mudra and Ninjutsu in ability slots. Keep their IDs and execution order.
    const mudra = new Set(["ninja-job-09", "ninja-job-10", "ninja-job-11", "ninja-job-15"]);
    const early = prepulls.filter(w => mudra.has(w.actionId)).map(w => ({
      ...w, instant: false, prepull: true, weaves: [],
    }));
    prepulls = prepulls.filter(w => !mudra.has(w.actionId));
    entries = entries.flatMap(entry => {
      const sequence: GcdEntry[] = [{ ...entry, weaves: [] }];
      for (const weave of entry.weaves) {
        if (mudra.has(weave.actionId)) sequence.push({
          id: weave.id, actionId: weave.actionId, alts: weave.alts, buffSeconds: weave.buffSeconds,
          prepull: entry.prepull, instant: false, lead: null, weaves: [],
        });
        else sequence[sequence.length - 1].weaves.push(weave);
      }
      return sequence;
    });
    if (early.length) entries = [
      ...[...entries.filter(e => e.prepull), ...early].sort((a, b) => (b.lead ?? 0) - (a.lead ?? 0)),
      ...entries.filter(e => !e.prepull),
    ];
  }
  return {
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
  };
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
