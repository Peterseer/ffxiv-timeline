import type { GcdEntry, Lang, PrepullAbility, Project } from "../types";

const CURRENT_KEY = "ffxiv-timeline-v1";
const LIBRARY_KEY = "ffxiv-timeline-library-v1";
const RECENT_KEY = "ffxiv-timeline-recent-v1";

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

export function loadProject(): Project | null {
  try {
    return normalizeProject(JSON.parse(localStorage.getItem(CURRENT_KEY) ?? "null"));
  } catch {
    return null;
  }
}

export function saveProject(project: Project) {
  localStorage.setItem(CURRENT_KEY, JSON.stringify(project));
}

export function loadLibrary(): Project[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(LIBRARY_KEY) ?? "[]") as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => normalizeProject(item)).filter((item): item is Project => item !== null);
  } catch {
    return [];
  }
}

export function saveLibrary(timelines: Project[]) {
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(timelines));
}

export function upsertTimeline(project: Project) {
  const library = loadLibrary();
  const index = library.findIndex((item) => item.id === project.id);
  if (index >= 0) library[index] = project;
  else library.unshift(project);
  saveLibrary(library);
  return library;
}

export function removeTimeline(id: string) {
  const library = loadLibrary().filter((item) => item.id !== id);
  saveLibrary(library);
  return library;
}

export function mergeLibrary(incoming: unknown[]) {
  const library = loadLibrary();
  const byId = new Map(library.map((item) => [item.id, item]));
  let added = 0;
  for (const raw of incoming) {
    const project = normalizeProject(raw);
    if (!project) continue;
    if (!byId.has(project.id)) added += 1;
    byId.set(project.id, project);
  }
  const next = [...byId.values()];
  saveLibrary(next);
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

export function normalizeProject(raw: unknown): Project | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Partial<Project>;
  if (typeof value.jobId !== "string" || !Array.isArray(value.entries)) return null;
  const lang: Lang = value.lang === "en" ? "en" : "cn";
  return {
    id: typeof value.id === "string" && value.id ? value.id : crypto.randomUUID(),
    title: typeof value.title === "string" ? value.title : "未命名",
    jobId: value.jobId,
    level: clamp(value.level, 1, 100, 100),
    patch: typeof value.patch === "string" && value.patch && value.patch !== "Dawntrail Patch 7.5" ? value.patch : "金曦之遗辉 7.5",
    weaponGcd: clamp(value.weaponGcd, 1.2, 4, 2.5),
    spellGcd: clamp(value.spellGcd, 1.2, 8, 2.5),
    linkSpellGcd: value.linkSpellGcd !== false,
    weaveLock: clamp(value.weaveLock, 0.4, 1.5, 0.7),
    lang,
    entries: value.entries.map(normalizeEntry),
    prepulls: Array.isArray(value.prepulls) ? value.prepulls.map(normalizePrepull).filter((item) => item !== null) : [],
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
  localStorage.setItem(RECENT_KEY, JSON.stringify(all));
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
    alts: stringList(value.alts),
    buffSeconds: typeof buff === "number" && Number.isFinite(buff) ? clamp(buff, 0, 120, 0) : null,
  };
}

function normalizeEntry(raw: GcdEntry): GcdEntry {
  return {
    ...raw,
    alts: stringList(raw.alts),
    weaves: (raw.weaves ?? []).map((weave) => ({ ...weave, alts: stringList(weave.alts) })),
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
