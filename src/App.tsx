import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { toBlob } from "html-to-image";
import { Palette } from "./components/Palette";
import { Timeline } from "./components/Timeline";
import { actionMap, actionsForJob, buffLabel, displayName, jobById } from "./lib/actions";
import {
  downloadJson,
  libraryFile,
  loadWorkspace,
  loadRecent,
  mergeLibrary,
  normalizeProject,
  rememberRecent,
  saveWorkspace,
  timelineFile,
  withActive,
} from "./lib/storage";
import { paladinOpener } from "./lib/sample";
import { fmtTime, isGcd, planTimeline, round2, weaveRange, WEAVE_MARGIN } from "./lib/timing";
import { passiveHaste, repertoireGains } from "./lib/haste";
import type { GcdPlan, PrepullPlan, WeavePlan } from "./lib/timing";
import type { Action, GcdEntry, InsertTarget, PrepullAbility, Project, Selection, SlotRef, WeaveEntry } from "./types";

type HistorySnap = { entries: GcdEntry[]; prepulls: PrepullAbility[] };

const GCD_PRESETS = [2.5, 2.45, 2.4, 2.14];

function blankProject(jobId = "paladin", lang: Project["lang"] = "cn"): Project {
  const job = jobById(jobId);
  return {
    id: crypto.randomUUID(),
    title: lang === "cn" ? job.cn + "标准开场" : job.en + " Standard Opener",
    jobId,
    level: 100,
    patch: "金曦之遗辉 7.5",
    weaponGcd: 2.5,
    spellGcd: 2.5,
    linkSpellGcd: true,
    weaveLock: 0.7,
    lang,
    entries: [],
    prepulls: [],
  };
}

export function App({ migrationFailed = false }: { migrationFailed?: boolean }) {
  const [library, setLibrary] = useState(() => loadWorkspace(() => ({ ...blankProject(), entries: safeOpener() })));
  const project = library[0];
  const [saveFailed, setSaveFailed] = useState(false);
  const [selection, setSelection] = useState<Selection>(null);
  const pxPerSec = 118;
  const [viewZoom, setViewZoom] = useState(1);
  const [cardSize, setCardSize] = useState({ width: 720, height: 620 });
  const [prepullArm, setPrepullArm] = useState(false);
  const [toast, setToast] = useState("");
  const [exporting, setExporting] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportName, setExportName] = useState("");
  const [lastExportPath, setLastExportPath] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>(() => loadRecent(project.jobId));
  const [jobsCollapsed, setJobsCollapsed] = useState(() => project.entries.length > 0 || project.prepulls.length > 0);
  const [altTarget, setAltTarget] = useState<Selection>(null);
  const [dragAction, setDragAction] = useState<Action | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; target: SlotRef } | null>(null);
  const history = useRef<HistorySnap[]>([]);
  const cardRef = useRef<HTMLDivElement>(null);
  const stageScrollRef = useRef<HTMLDivElement>(null);
  const previousZoom = useRef(1);
  const toastTimer = useRef(0);
  const oneFileRef = useRef<HTMLInputElement>(null);
  const libraryFileRef = useRef<HTMLInputElement>(null);

  const actions = useMemo(() => actionsForJob(project.jobId), [project.jobId]);
  const byId = useMemo(() => actionMap(project.jobId), [project.jobId]);
  const spellGcd = project.linkSpellGcd ? project.weaponGcd : project.spellGcd;
  const plan = useMemo(
    () =>
      planTimeline(
        project.entries,
        byId,
        project.weaponGcd,
        spellGcd,
        project.weaveLock,
        (action) => buffLabel(action, project.lang),
        project.prepulls,
        project.level,
      ),
    [project.entries, project.prepulls, byId, project.weaponGcd, spellGcd, project.weaveLock, project.lang, project.level],
  );

  useLayoutEffect(() => {
    const node = cardRef.current;
    if (!node) return;
    const measure = () => {
      const width = node.offsetWidth;
      const height = node.offsetHeight;
      setCardSize((previous) => previous.width === width && previous.height === height ? previous : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const scroller = stageScrollRef.current;
    const before = previousZoom.current;
    previousZoom.current = viewZoom;
    if (!scroller || before === viewZoom) return;
    const ratio = viewZoom / before;
    const padding = 18;
    scroller.scrollLeft = (scroller.scrollLeft + scroller.clientWidth / 2 - padding) * ratio + padding - scroller.clientWidth / 2;
    scroller.scrollTop = (scroller.scrollTop + scroller.clientHeight / 2 - padding) * ratio + padding - scroller.clientHeight / 2;
  }, [viewZoom]);

  useLayoutEffect(() => {
    try {
      saveWorkspace(library);
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }, [library]);

  useEffect(() => {
    setRecent(loadRecent(project.jobId));
  }, [project.jobId]);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        removeSelected();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
      } else if (event.key === "Escape") {
        setSelection(null);
        setMenu(null);
        setAltTarget(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function notify(text: string) {
    setToast(text);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2400);
  }

  function setProject(next: Project) {
    setLibrary(previous => withActive(previous, next));
  }

  function commit(entries: GcdEntry[], prepulls: PrepullAbility[] = project.prepulls) {
    history.current.push({ entries: project.entries, prepulls: project.prepulls });
    if (history.current.length > 40) history.current.shift();
    setProject({ ...project, entries, prepulls });
  }

  function undo() {
    const prev = history.current.pop();
    if (!prev) return;
    setProject({ ...project, entries: prev.entries, prepulls: prev.prepulls });
  }

  function patch(partial: Partial<Project>) {
    setProject({ ...project, ...partial });
  }

  function selectedGcdId() {
    if (!selection || selection.kind === "prepull") return project.entries.at(-1)?.id ?? null;
    if (selection.kind === "gcd") return selection.id;
    return selection.parentId;
  }

  const recentActions = useMemo(
    () => recent.map((id) => byId.get(id)).filter((action): action is Action => !!action),
    [recent, byId],
  );

  function touchRecent(action: Action) {
    setRecent(rememberRecent(project.jobId, action.id));
  }

  function addAction(action: Action) {
    touchRecent(action);
    if (altTarget) {
      addAlternative(altTarget, action);
      return;
    }
    if (isGcd(action)) {
      const entry: GcdEntry = {
        id: crypto.randomUUID(),
        actionId: action.id,
        prepull: prepullArm,
        lead: null,
        instant: false,
        alts: [],
        buffSeconds: null,
        weaves: [],
      };
      const entries = project.entries.slice();
      if (prepullArm) {
        const prefix = entries.findIndex((item) => !item.prepull);
        const at = prefix === -1 ? entries.length : prefix;
        entries.splice(at, 0, entry);
      } else {
        const parent = selectedGcdId();
        const index = entries.findIndex((item) => item.id === parent);
        entries.splice(index >= 0 ? index + 1 : entries.length, 0, entry);
      }
      commit(entries);
      setSelection({ kind: "gcd", id: entry.id });
      return;
    }

    if (prepullArm) {
      const lock = action.pet ? 0 : action.animationLock || project.weaveLock;
      const entry: PrepullAbility = {
        id: crypto.randomUUID(),
        actionId: action.id,
        lead: action.pet ? 0 : defaultPrepullLead(project.prepulls, lock, byId, project.weaveLock),
        buffSeconds: null,
        alts: [],
      };
      commit(project.entries, [...project.prepulls, entry]);
      setSelection({ kind: "prepull", id: entry.id });
      return;
    }

    const parentId = selectedGcdId();
    if (!parentId) {
      notify("先放一个战技或魔法，或将开关切到「开怪前」。");
      return;
    }
    const parentPlan = plan.gcds.find((item) => item.entry.id === parentId);
    if (!parentPlan || (!action.pet && parentPlan.weaves.length >= parentPlan.slots)) {
      notify("这个 GCD 间隔最多只能插入 " + (parentPlan?.slots ?? 0) + " 个能力技。");
      return;
    }
    const weave: WeaveEntry = { id: crypto.randomUUID(), actionId: action.id, buffSeconds: null, alts: [] };
    const other = parentPlan.weaves[0];
    const placeBefore = !action.pet && other && (other.slot === 1 || other.time > (parentPlan.windowStart + parentPlan.weaveEnd) / 2);
    const entries = insertWeave(project.entries, parentId, weave, placeBefore ? other.id : null);
    commit(entries);
    setSelection({ kind: "weave", id: weave.id, parentId });
    const parent = plan.gcds.find((item) => item.entry.id === parentId);
    if (parent) warnWeaveOverflow(parent, entries);
  }

  function warnWeaveOverflow(parent: ReturnType<typeof planTimeline>["gcds"][number], entries: GcdEntry[]) {
    const updated = planTimeline(
      entries, byId, project.weaponGcd, spellGcd, project.weaveLock,
      (action) => buffLabel(action, project.lang), project.prepulls, project.level,
    ).gcds.find((item) => item.entry.id === parent.entry.id);
    if (!updated || updated.clip <= parent.clip + 0.02) return;
    const free = parent.windowEnd - parent.clip - parent.windowStart;
    const used = Math.max(0, ...parent.weaves.map((item) => item.time + item.lock - parent.windowStart));
    notify("这个窗口只剩 " + fmtTime(Math.max(0, free - used)) + "s，插入后会把后面的 GCD 挤后 " + fmtTime(updated.clip - parent.clip) + "s。");
  }


  function insertAction(actionId: string, target: InsertTarget | null) {
    const action = byId.get(actionId);
    if (!action || !target) return;
    if (isGcd(action) !== (target.kind === "gcd-place")) return;
    touchRecent(action);
    if (target.kind === "gcd-place") {
      const entry: GcdEntry = { id: crypto.randomUUID(), actionId: action.id, prepull: target.prepull, lead: null, instant: false, alts: [], buffSeconds: null, weaves: [] };
      const entries = project.entries.slice();
      const at = target.beforeId ? entries.findIndex((item) => item.id === target.beforeId) : entries.length;
      entries.splice(at < 0 ? entries.length : at, 0, entry);
      commit(entries);
      setSelection({ kind: "gcd", id: entry.id });
      return;
    }
    if (target.kind === "prepull-ability") {
      const entry: PrepullAbility = { id: crypto.randomUUID(), actionId: action.id, lead: clamp(round2(target.lead), 0, 30), buffSeconds: null, alts: [] };
      commit(project.entries, [...project.prepulls, entry]);
      setSelection({ kind: "prepull", id: entry.id });
      return;
    }
    const parentPlan = plan.gcds.find((item) => item.entry.id === target.parentId);
    if (!parentPlan || (!action.pet && (parentPlan.weaves.length >= parentPlan.slots || target.slot >= parentPlan.slots))) {
      notify("这个 GCD 间隔最多只能插入 " + (parentPlan?.slots ?? 0) + " 个能力技。");
      return;
    }
    const weave: WeaveEntry = { id: crypto.randomUUID(), actionId: action.id, slot: target.slot, offset: target.offset, buffSeconds: null, alts: [] };
    const entries = insertWeave(project.entries, target.parentId, weave, target.beforeWeaveId);
    commit(entries);
    setSelection({ kind: "weave", id: weave.id, parentId: target.parentId });
    const parent = plan.gcds.find((item) => item.entry.id === target.parentId);
    if (parent) warnWeaveOverflow(parent, entries);
  }

  function removeSelected() {
    if (!selection) return;
    if (selection.kind === "gcd") {
      commit(project.entries.filter((entry) => entry.id !== selection.id));
    } else if (selection.kind === "prepull") {
      commit(
        project.entries,
        project.prepulls.filter((item) => item.id !== selection.id),
      );
    } else {
      commit(
        project.entries.map((entry) =>
          entry.id === selection.parentId
            ? { ...entry, weaves: entry.weaves.filter((weave) => weave.id !== selection.id) }
            : entry,
        ),
      );
    }
    setSelection(null);
  }

  function updateGcd(id: string, partial: Partial<GcdEntry>) {
    commit(project.entries.map((entry) => (entry.id === id ? { ...entry, ...partial } : entry)));
  }

  function updatePrepull(id: string, partial: Partial<PrepullAbility>) {
    commit(
      project.entries,
      project.prepulls.map((item) => (item.id === id ? { ...item, ...partial } : item)),
    );
  }

  function updateWeave(parentId: string, weaveId: string, partial: Partial<WeaveEntry>) {
    commit(
      project.entries.map((entry) =>
        entry.id === parentId
          ? { ...entry, weaves: entry.weaves.map((weave) => (weave.id === weaveId ? { ...weave, ...partial } : weave)) }
          : entry,
      ),
    );
  }

  function moveGcd(dir: -1 | 1) {
    if (selection?.kind !== "gcd") return;
    const index = project.entries.findIndex((entry) => entry.id === selection.id);
    const next = index + dir;
    if (index < 0 || next < 0 || next >= project.entries.length) return;
    const entries = project.entries.slice();
    const [item] = entries.splice(index, 1);
    entries.splice(next, 0, item);
    commit(entries);
  }

  function moveWeave(dir: -1 | 1) {
    if (selection?.kind !== "weave") return;
    commit(
      project.entries.map((entry) => {
        if (entry.id !== selection.parentId) return entry;
        const index = entry.weaves.findIndex((weave) => weave.id === selection.id);
        let next = index + dir;
        while (entry.weaves[next] && byId.get(entry.weaves[next].actionId)?.pet) next += dir;
        if (index < 0 || !entry.weaves[next]) return entry;
        const weaves = entry.weaves.slice();
        const item = weaves[index], neighbor = weaves[next];
        weaves[index] = { ...neighbor, slot: item.slot, offset: item.offset };
        weaves[next] = { ...item, slot: neighbor.slot, offset: neighbor.offset };
        return { ...entry, weaves };
      }),
    );
  }

  function addAlternative(target: SlotRef, action: Action) {
    if (target.kind === "prepull") {
      const item = project.prepulls.find((entry) => entry.id === target.id);
      if (!item || !canTakeAlt(item, action.id)) {
        notify("这个格子已经有这个技能，或者备选已经有两个了。");
        setAltTarget(null);
        return;
      }
      commit(
        project.entries,
        project.prepulls.map((entry) => (entry.id === target.id ? withAlt(entry, action.id) : entry)),
      );
      setAltTarget(null);
      notify(`已把${displayName(action, project.lang)}加进备选。`);
      return;
    }
    const placed = project.entries.some((entry) => {
      if (target.kind === "gcd") return entry.id === target.id && canTakeAlt(entry, action.id);
      return entry.id === target.parentId && entry.weaves.some((weave) => weave.id === target.id && canTakeAlt(weave, action.id));
    });
    if (!placed) {
      notify("这个格子已经有这个技能，或者备选已经有两个了。");
      setAltTarget(null);
      return;
    }
    commit(
      project.entries.map((entry) => {
        if (target.kind === "gcd") return entry.id === target.id ? withAlt(entry, action.id) : entry;
        if (entry.id !== target.parentId) return entry;
        return {
          ...entry,
          weaves: entry.weaves.map((weave) => (weave.id === target.id ? withAlt(weave, action.id) : weave)),
        };
      }),
    );
    setAltTarget(null);
    notify(`已把${displayName(action, project.lang)}加进备选。`);
  }

  function clearAlts(target: SlotRef) {
    if (target.kind === "prepull") {
      commit(
        project.entries,
        project.prepulls.map((entry) => (entry.id === target.id ? { ...entry, alts: [] } : entry)),
      );
      return;
    }
    commit(
      project.entries.map((entry) => {
        if (target.kind === "gcd") return entry.id === target.id ? { ...entry, alts: [] } : entry;
        if (entry.id !== target.parentId) return entry;
        return {
          ...entry,
          weaves: entry.weaves.map((weave) => (weave.id === target.id ? { ...weave, alts: [] } : weave)),
        };
      }),
    );
  }

  function removeTarget(target: SlotRef) {
    if (target.kind === "gcd") commit(project.entries.filter((entry) => entry.id !== target.id));
    else if (target.kind === "prepull") commit(project.entries, project.prepulls.filter((item) => item.id !== target.id));
    else {
      commit(
        project.entries.map((entry) =>
          entry.id === target.parentId ? { ...entry, weaves: entry.weaves.filter((weave) => weave.id !== target.id) } : entry,
        ),
      );
    }
    setSelection(null);
    setMenu(null);
    setAltTarget(null);
  }

  function setPrepull(id: string, prepull: boolean) {
    const entries = project.entries.slice();
    const index = entries.findIndex((entry) => entry.id === id);
    if (index < 0) return;
    const [item] = entries.splice(index, 1);
    const next = { ...item, prepull, lead: prepull ? item.lead : null };
    const at = entries.findIndex((entry) => !entry.prepull);
    entries.splice(at < 0 ? entries.length : at, 0, next);
    commit(entries);
  }

  function reorder(from: SlotRef, target: InsertTarget) {
    if (from.kind === "gcd") {
      if (target.kind !== "gcd-place" || from.id === target.beforeId) return;
      const entries = project.entries.slice();
      const atFrom = entries.findIndex((item) => item.id === from.id);
      if (atFrom < 0) return;
      const [item] = entries.splice(atFrom, 1);
      const at = target.beforeId ? entries.findIndex((entry) => entry.id === target.beforeId) : entries.length;
      entries.splice(at < 0 ? entries.length : at, 0, { ...item, prepull: target.prepull, lead: target.prepull ? item.lead : null });
      if (entries.every((entry, index) => entry.id === project.entries[index]?.id && entry.prepull === project.entries[index]?.prepull)) return;
      commit(entries);
      return;
    }
    if (target.kind === "gcd-place") return;
    if (target.kind === "weave") {
      const parentPlan = plan.gcds.find((item) => item.entry.id === target.parentId);
      const withinSameGcd = from.kind === "weave" && from.parentId === target.parentId;
      const source = from.kind === "prepull" ? project.prepulls.find(w => w.id === from.id)
        : project.entries.find(e => e.id === from.parentId)?.weaves.find(w => w.id === from.id);
      if (!source) return;
      if (!parentPlan || (!byId.get(source.actionId)?.pet &&
        (target.slot >= parentPlan.slots || (!withinSameGcd && parentPlan.weaves.length >= parentPlan.slots)))) {
        notify("这个 GCD 间隔最多只能插入 " + (parentPlan?.slots ?? 0) + " 个能力技。");
        return;
      }
    }
    if (from.kind === "prepull") {
      const moving = project.prepulls.find((item) => item.id === from.id);
      if (!moving) return;
      const prepulls = project.prepulls.filter((item) => item.id !== from.id);
      if (target.kind === "prepull-ability") {
        commit(project.entries, [...prepulls, { ...moving, lead: clamp(round2(target.lead), 0, 30) }]);
        return;
      }
      const weave: WeaveEntry = { id: moving.id, actionId: moving.actionId, slot: target.slot, offset: target.offset, alts: moving.alts, buffSeconds: moving.buffSeconds, repertoire: moving.repertoire };
      const entries = insertWeave(project.entries, target.parentId, weave, target.beforeWeaveId);
      commit(entries, prepulls);
      setSelection({ kind: "weave", id: weave.id, parentId: target.parentId });
      return;
    }
    let moving: WeaveEntry | undefined;
    const entries = project.entries.map((entry) => {
      if (entry.id !== from.parentId) return entry;
      moving = entry.weaves.find((item) => item.id === from.id);
      return { ...entry, weaves: entry.weaves.filter((item) => item.id !== from.id) };
    });
    if (!moving) return;
    if (target.kind === "prepull-ability") {
      const prepull: PrepullAbility = { ...moving, lead: clamp(round2(target.lead), 0, 30) };
      commit(entries, [...project.prepulls, prepull]);
      setSelection({ kind: "prepull", id: prepull.id });
      return;
    }
    const weave = { ...moving, slot: target.slot, offset: target.offset };
    const updated = insertWeave(entries, target.parentId, weave, target.beforeWeaveId);
    if (JSON.stringify(updated) !== JSON.stringify(project.entries)) commit(updated);
    setSelection({ kind: "weave", id: weave.id, parentId: target.parentId });
  }

  function loadSample() {
    remember({ ...blankProject("paladin", project.lang), entries: paladinOpener() });
    notify("已载入骑士标准开场。");
  }

  function changeJob(jobId: string) {
    if (jobId === project.jobId) return;
    remember(library.find(item => item.jobId === jobId) ?? blankProject(jobId, project.lang));
  }

  function remember(next: Project) {
    setJobsCollapsed(true);
    setProject(next);
    history.current = [];
    setSelection(null);
    setAltTarget(null);
    setMenu(null);
    setPrepullArm(false);
    setDragAction(null);
  }

  function saveOne() {
    downloadJson(`${project.title || "时间轴"}.json`, timelineFile(project));
    notify(`已保存「${project.title || "未命名"}」。`);
  }

  function saveAsNew() {
    const fresh = blankProject(project.jobId, project.lang);
    const title = ["", "标准开场", "Standard Opener"].includes(project.title.trim()) ? fresh.title : project.title;
    const next = { ...project, id: fresh.id, title };
    remember(next);
    downloadJson(`${next.title || "时间轴"}.json`, timelineFile(next));
    notify("已另存为一条新时间轴。");
  }

  function openFromLibrary(id: string) {
    const found = library.find((item) => item.id === id);
    if (!found) return;
    remember(found);
    notify(`已加载「${found.title || "未命名"}」。`);
  }

  function deleteFromLibrary() {
    const remaining = library.filter(item => item.id !== project.id);
    setLibrary(remaining);
    remember(remaining[0] ?? blankProject(project.jobId, project.lang));
    notify("已从时间轴库移除。");
  }

  function saveWholeLibrary() {
    downloadJson("时间轴库.json", libraryFile(library));
    notify(`已保存时间轴库，共 ${library.length} 条。`);
  }

  async function onImportOne(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text()) as { kind?: string; timeline?: unknown; timelines?: unknown[] };
      if (data?.kind === "ffxiv-timeline-library" && Array.isArray(data.timelines)) {
        importLibrary(data.timelines);
        return;
      }
      const timeline = normalizeProject(data?.kind === "ffxiv-timeline" ? data.timeline : data);
      if (!timeline) {
        notify("这个文件不是时间轴。");
        return;
      }
      remember(timeline);
      notify(`已加载「${timeline.title || "未命名"}」。`);
    } catch {
      notify("文件读不出来。");
    }
  }

  async function onImportLibrary(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text()) as { kind?: string; timeline?: unknown; timelines?: unknown };
      const list = Array.isArray(data)
        ? data
        : data?.kind === "ffxiv-timeline-library" && Array.isArray(data.timelines)
          ? data.timelines
          : data?.timeline
            ? [data.timeline]
            : data?.kind === "ffxiv-timeline"
              ? [data]
              : null;
      if (!list) {
        notify("这个文件不是时间轴库。");
        return;
      }
      importLibrary(list);
    } catch {
      notify("文件读不出来。");
    }
  }

  function importLibrary(list: unknown[]) {
    setLibrary(previous => mergeLibrary(previous, list).library);
    history.current = [];
    setSelection(null);
    setAltTarget(null);
    notify("时间轴库已导入。");
  }

  function openExportDialog() {
    if (exporting) return;
    setExportName(project.title || "时间轴");
    setExportDialogOpen(true);
  }

  async function exportPng() {
    const node = cardRef.current;
    if (!node || exporting) return;
    const name = exportName.trim().replace(/\.png$/i, "") || "时间轴";
    setExportDialogOpen(false);
    setLastExportPath(null);
    setExporting(true);
    node.classList.add("exporting");
    try {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      const width = node.scrollWidth;
      const height = node.scrollHeight;
      const pixelRatio = Math.min(2, 8192 / Math.max(width, height), Math.sqrt(12000000 / (width * height)));
      const blob = await toBlob(node, {
        pixelRatio,
        backgroundColor: "#101010",
        skipFonts: true,
        cacheBust: false,
      });
      if (!blob) throw new Error("无法生成图片");
      const filename = name.replace(/[\\/:*?"<>|]/g, "_") + ".png";
      if (window.timelineDesktop) {
        const filePath = await window.timelineDesktop.savePng(filename, await blob.arrayBuffer());
        if (filePath) {
          setLastExportPath(filePath);
          notify("图片已保存。");
        }
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 60000);
        notify("图片已开始下载。");
      }
    } catch (error) {
      console.error("PNG export failed", error);
      notify(String(error).includes("SAVE_DIALOG_FAILED")
        ? "保存窗口异常退出。请在这里填好中文名称，再打开保存窗口重试。"
        : "导出失败，请缩小时间轴或检查保存位置后重试。");
    } finally {
      node.classList.remove("exporting");
      setExporting(false);
    }
  }

  const selectedPlan =
    selection?.kind === "prepull"
      ? undefined
      : plan.gcds.find((item) => item.entry.id === (selection?.kind === "gcd" ? selection.id : selection?.parentId));
  const selectedWeave = selection?.kind === "weave" && selectedPlan ? [...selectedPlan.weaves, ...selectedPlan.pets].find(w => w.id === selection.id) : undefined;
  const selectedPrepull = selection?.kind === "prepull" ? plan.prepulls.find((item) => item.entry.id === selection.id) : undefined;
  const selectedAction = selectedWeave?.action ?? selectedPrepull?.action ?? selectedPlan?.action ?? null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">FF14 Timeline</div>
        <label className="field grow">
          标题
          <input value={project.title} onChange={(event) => patch({ title: event.target.value })} />
        </label>
        <label className="field">
          等级
          <input
            type="number"
            min={1}
            max={100}
            value={project.level}
            onChange={(event) => patch({ level: clamp(Number(event.target.value), 1, 100) })}
          />
        </label>
        <label className="field grow">
          版本
          <input value={project.patch} onChange={(event) => patch({ patch: event.target.value })} />
        </label>
        <div className="field" title="填写只计装备技速的基础间隔。职业特性和战斗中的加速由时间轴计算。">
          基础战技 GCD
          <input
            type="number"
            min={1.2}
            max={4}
            step={0.01}
            value={project.weaponGcd}
            onChange={(event) => {
              const weaponGcd = clamp(Number(event.target.value), 1.2, 4);
              patch(project.linkSpellGcd ? { weaponGcd, spellGcd: weaponGcd } : { weaponGcd });
            }}
          />
          <div className="presets">
            {GCD_PRESETS.map((value) => (
              <button key={value} type="button" onClick={() => patch(project.linkSpellGcd ? { weaponGcd: value, spellGcd: value } : { weaponGcd: value })}>
                {value.toFixed(2)}
              </button>
            ))}
          </div>
          {passiveHaste(project.jobId, project.level) > 0 &&
            <span>职业攻速 −{passiveHaste(project.jobId, project.level)}%</span>}
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={project.linkSpellGcd}
            onChange={(event) =>
              patch({
                linkSpellGcd: event.target.checked,
                spellGcd: event.target.checked ? project.weaponGcd : project.spellGcd,
              })
            }
          />
          魔法同间隔
        </label>
        {!project.linkSpellGcd && (
          <label className="field">
            基础魔法 GCD
            <input
              type="number"
              min={1.2}
              max={8}
              step={0.01}
              value={project.spellGcd}
              onChange={(event) => patch({ spellGcd: clamp(Number(event.target.value), 1.2, 8) })}
            />
          </label>
        )}
        <label className="field">
          能力硬直
          <input
            type="number"
            min={0.4}
            max={1.5}
            step={0.05}
            value={project.weaveLock}
            onChange={(event) => patch({ weaveLock: clamp(Number(event.target.value), 0.4, 1.5) })}
          />
        </label>
        <div className="lang">
          <button type="button" className={project.lang === "cn" ? "is-on" : ""} onClick={() => patch({ lang: "cn" })}>
            中文
          </button>
          <button type="button" className={project.lang === "en" ? "is-on" : ""} onClick={() => patch({ lang: "en" })}>
            EN
          </button>
        </div>
      </header>

      <div className="workspace">
        <Palette
          project={{ ...project, spellGcd }}
          actions={actions}
          recent={recentActions}
          jobsCollapsed={jobsCollapsed}
          altArmed={!!altTarget}
          onPick={addAction}
          onJob={changeJob}
          onToggleJobs={() => setJobsCollapsed((value) => !value)}
          onDragAction={setDragAction}
        />
        <main className="stage">
          <div className="stage-tools">
            <div className="pull-mode">
              <span>下一发</span>
              <span className={!prepullArm ? "is-active" : ""}>开怪后</span>
              <button type="button" role="switch" aria-label="下一发放在开怪前" aria-checked={prepullArm} className="pull-switch" onClick={() => setPrepullArm((value) => !value)}><span /></button>
              <span className={prepullArm ? "is-active" : ""}>开怪前</span>
            </div>
            <div className="view-zoom" role="group" aria-label="时间轴视图缩放">
              <span>视图</span>
              <button type="button" aria-label="缩小时间轴视图" disabled={viewZoom <= 0.1} onClick={() => setViewZoom((value) => Math.max(0.1, Math.round((value - 0.1) * 100) / 100))}>−</button>
              <input type="range" min={10} max={200} step={1} value={Math.round(viewZoom * 100)} aria-label="时间轴视图缩放比例" onChange={(event) => setViewZoom(Number(event.target.value) / 100)} />
              <button type="button" aria-label="放大时间轴视图" disabled={viewZoom >= 2} onClick={() => setViewZoom((value) => Math.min(2, Math.round((value + 0.1) * 100) / 100))}>＋</button>
              <button type="button" className="view-zoom-value" title="恢复 100% 视图" onClick={() => setViewZoom(1)}>{Math.round(viewZoom * 100)}%</button>
              <button type="button" title="将整条时间轴适应当前窗口" onClick={() => {
                const scroller = stageScrollRef.current;
                if (!scroller) return;
                const ratio = Math.min((scroller.clientWidth - 36) / cardSize.width, (scroller.clientHeight - 36) / cardSize.height);
                setViewZoom(clamp(Math.floor(ratio * 100) / 100, 0.1, 2));
              }}>适应</button>

            </div>
            <button type="button" onClick={loadSample}>
              骑士示例
            </button>
            <button type="button" onClick={() => { commit([]); setSelection(null); }}>
              清空
            </button>
            <button type="button" onClick={undo}>
              撤销
            </button>
            <button type="button" className="primary" onClick={openExportDialog} disabled={exporting}>
              {exporting ? "正在导出…" : "导出图片"}
            </button>
            {lastExportPath && window.timelineDesktop && (
              <button type="button" onClick={() => window.timelineDesktop?.revealPng(lastExportPath)}>
                打开图片位置
              </button>
            )}
          </div>
          <div className="library-bar">
            <button type="button" onClick={() => remember(blankProject(project.jobId, project.lang))}>新建时间轴</button>
            <button type="button" onClick={saveOne}>
              导出时间轴
            </button>
            <button type="button" onClick={saveAsNew}>
              另存为
            </button>
            <label className="library-pick">
              时间轴库
              <select value={library.some((item) => item.id === project.id) ? project.id : ""} onChange={(event) => openFromLibrary(event.target.value)}>
                <option value="" disabled>
                  {library.length ? "选择一条" : "还没有保存"}
                </option>
                {library.map((item) => (
                  <option key={item.id} value={item.id}>
                    {(item.title || "未命名") + " · " + jobById(item.jobId).cn}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={deleteFromLibrary} disabled={!library.some((item) => item.id === project.id)}>
              从库移除
            </button>
            <button type="button" onClick={() => oneFileRef.current?.click()}>
              加载时间轴
            </button>
            <button type="button" onClick={saveWholeLibrary}>
              导出时间轴库
            </button>
            <button type="button" onClick={() => libraryFileRef.current?.click()}>
              导入时间轴库
            </button>
            <input ref={oneFileRef} type="file" accept="application/json,.json" hidden onChange={onImportOne} />
            <input ref={libraryFileRef} type="file" accept="application/json,.json" hidden onChange={onImportLibrary} />
            <span className={saveFailed ? "warn" : "muted"} role="status">
              {saveFailed ? "自动保存失败，请导出时间轴库备份" : "已自动保存"}
            </span>
            {migrationFailed && <span className="warn">旧版时间轴读取失败，下次启动会重试。</span>}
          </div>
          <div className="stage-scroll" ref={stageScrollRef}>
            <div className="stage-zoom-frame" style={{ width: cardSize.width * viewZoom, height: cardSize.height * viewZoom }}>
              <div className="stage-zoom-content" style={{ transform: "scale(" + viewZoom + ")" }}>
                <Timeline
                  project={{ ...project, spellGcd }}
                  plans={plan.gcds}
                  prepulls={plan.prepulls}
                  buffs={plan.buffs}
                  selection={selection}
                  altTarget={altTarget}
                  pxPerSec={pxPerSec}
                  cardRef={cardRef}
                  onSelect={setSelection}
                  onContext={(point, target) => setMenu({ ...point, target })}
                  onLead={(id, lead) => updateGcd(id, { lead })}
                  onPrepullLead={(id, lead) => updatePrepull(id, { lead })}
                  onReorder={reorder}
                  dragAction={dragAction}
                  onInsert={insertAction}
                />
              </div>
            </div>
          </div>
          <Inspector
            project={{ ...project, spellGcd }}
            plan={selectedPlan}
            prepull={selectedPrepull}
            weave={selectedWeave}
            action={selectedAction}
            onGcd={updateGcd}
            onWeave={updateWeave}
            onPrepullAbility={updatePrepull}
            onRemove={removeSelected}
            onMoveGcd={moveGcd}
            onMoveWeave={moveWeave}
            onPrepull={setPrepull}
          />
        </main>
      </div>
      {toast && <div className="toast">{toast}</div>}
      {exportDialogOpen && (
        <div className="export-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setExportDialogOpen(false); }}>
          <form className="export-dialog" onSubmit={(event) => { event.preventDefault(); void exportPng(); }}>
            <h2>导出图片</h2>
            <label htmlFor="export-name">图片名称</label>
            <input
              id="export-name"
              autoFocus
              value={exportName}
              onChange={(event) => setExportName(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter" && event.nativeEvent.isComposing) event.preventDefault(); }}
            />
            <p>{window.timelineDesktop ? "接下来会打开系统另存为窗口，可选择保存位置。" : "图片将保存到浏览器下载文件夹。"}</p>
            <div className="export-actions">
              <button type="button" onClick={() => setExportDialogOpen(false)}>取消</button>
              <button type="submit" className="primary">继续到保存窗口</button>
            </div>
          </form>
        </div>
      )}
      {menu && (
        <div className="ctx" style={{ left: menu.x, top: menu.y }} onMouseDown={(event) => event.stopPropagation()}>
          <button
            type="button"
            onClick={() => {
              setAltTarget(menu.target);
              setMenu(null);
              notify("点左侧技能，把它加进这个格子的备选。");
            }}
          >
            添加备选技能
          </button>
          <button
            type="button"
            onClick={() => {
              clearAlts(menu.target);
              setMenu(null);
            }}
          >
            清除备选
          </button>
          <button type="button" onClick={() => removeTarget(menu.target)}>
            删除
          </button>
        </div>
      )}
    </div>
  );
}

function Inspector({
  project,
  plan,
  prepull,
  weave,
  action,
  onGcd,
  onWeave,
  onPrepullAbility,
  onRemove,
  onMoveGcd,
  onMoveWeave,
  onPrepull,
}: {
  project: Project;
  plan: ReturnType<typeof planTimeline>["gcds"][number] | undefined;
  prepull?: PrepullPlan;
  weave?: WeavePlan;
  action: Action | null;
  onGcd: (id: string, partial: Partial<GcdEntry>) => void;
  onWeave: (parentId: string, weaveId: string, partial: Partial<WeaveEntry>) => void;
  onPrepullAbility: (id: string, partial: Partial<PrepullAbility>) => void;
  onRemove: () => void;
  onMoveGcd: (dir: -1 | 1) => void;
  onMoveWeave: (dir: -1 | 1) => void;
  onPrepull: (id: string, prepull: boolean) => void;
}) {
  if (prepull && action) {
    const ready = round2(prepull.time + prepull.lock);
    const autoBuff = action.buff?.duration ?? 0;
    return (
      <footer className="inspector">
        <div>
          <strong>{displayName(action, project.lang)}</strong>
          <p>
            开怪前 {fmtTime(-prepull.time)}s 按下，硬直 {fmtTime(prepull.lock)}s，效果从 {fmtTime(ready)}s 开始。这段不占 GCD。
          </p>
        </div>
        <div className="inspector-actions">
          {action.en === "Army's Paeon" && <RepertoireInput key={prepull.entry.id} value={prepull.entry.repertoire}
            onChange={repertoire => onPrepullAbility(prepull.entry.id, { repertoire })} />}
          <label className="field">
            使用时间
            <input
              type="number"
              step={0.05}
              min={-30}
              max={0}
              value={round2(prepull.time)}
              onChange={(event) => {
                const n = Number(event.target.value);
                if (!Number.isFinite(n)) return;
                onPrepullAbility(prepull.entry.id, { lead: clamp(n <= 0 ? -n : n, 0, 30) });
              }}
            />
          </label>
          <label className="field">
            强化线
            <input
              type="number"
              min={0}
              max={120}
              step={1}
              placeholder={autoBuff ? String(autoBuff) : "无"}
              value={prepull.entry.buffSeconds ?? ""}
              onChange={(event) => {
                const raw = event.target.value;
                const seconds = raw === "" ? null : clamp(Number(raw), 0, 120);
                onPrepullAbility(prepull.entry.id, { buffSeconds: seconds });
              }}
            />
          </label>
          <button type="button" onClick={onRemove}>
            删除
          </button>
        </div>
      </footer>
    );
  }
  if (!plan || !action) {
    return <footer className="inspector empty">选中能力技可微调按下时刻。Delete 删除，Ctrl+Z 撤销。</footer>;
  }
  const entry = plan.entry;
  const name = displayName(action, project.lang);
  const cast = plan.cast;
  const free = Math.max(0, plan.weaveEnd - plan.windowStart);
  const slots = plan.slots;
  const buffValue = weave ? entry.weaves.find((item) => item.id === weave.id)?.buffSeconds : entry.buffSeconds;
  const autoBuff = action.buff?.duration ?? 0;

  return (
    <footer className="inspector">
      <div>
        <strong>{name}</strong>
        <p>
          {weave
            ? `${fmtTime(weave.time)}s ${action.pet ? "召唤兽行动" : "按下，硬直 " + fmtTime(weave.lock) + "s"}。`
            : cast > 0
            ? `咏唱 ${fmtTime(cast)}s，这一段 GCD 实际间隔 ${fmtTime(plan.span)}s。咏唱时不能插能力技，结束后还剩 ${fmtTime(free)}s，最多 ${slots} 个。`
            : `即时 GCD，间隔 ${fmtTime(plan.span)}s。最多 ${slots} 个能力技。已插入 ${plan.weaves.length} 个。`}
        </p>
        {plan.baseCast - cast > 0.05 && isGcd(action) && (
          <p>
            咏唱被缩短了 {fmtTime(plan.baseCast - cast)}s
            {cast > 0 ? `，还要读 ${fmtTime(cast)}s。` : "，这段已经变成即时，可以插入更多能力技。"}
          </p>
        )}
        {plan.clip > 0.02 && isGcd(action) && <p className="warn">后续 GCD 后移 {fmtTime(plan.clip)}s。</p>}
      </div>
      <div className="inspector-actions">
        {weave && <WeavePosition key={weave.id} plan={plan} weave={weave}
          onChange={offset => onWeave(entry.id, weave.id, { offset })} />}
        {weave && action.en === "Army's Paeon" && <RepertoireInput key={weave.id} value={entry.weaves.find(w => w.id === weave.id)?.repertoire}
          onChange={repertoire => onWeave(entry.id, weave.id, { repertoire })} />}
        {isGcd(action) && action.cast > 0 && (
          <label className="check">
            <input type="checkbox" checked={entry.instant} onChange={(event) => onGcd(entry.id, { instant: event.target.checked })} />
            视为即时
          </label>
        )}
        {isGcd(action) && (
          <label className="check">
            <input type="checkbox" checked={entry.prepull} onChange={(event) => onPrepull(entry.id, event.target.checked)} />
            开怪前
          </label>
        )}
        {isGcd(action) && entry.prepull && (
          <label className="field">
            开怪前开始
            <input
              type="number"
              step={0.05}
              min={-15}
              max={0}
              value={round2(plan.time)}
              onChange={(event) => {
                const n = Number(event.target.value);
                if (!Number.isFinite(n)) return;
                onGcd(entry.id, { lead: clamp(n <= 0 ? -n : n, 0, 15), prepull: true });
              }}
            />
          </label>
        )}
        {isGcd(action) && entry.prepull && (
          <button type="button" onClick={() => onGcd(entry.id, { lead: null })}>
            按咏唱对齐
          </button>
        )}
        <label className="field">
          强化线
          <input
            type="number"
            min={0}
            max={120}
            step={1}
            placeholder={autoBuff ? String(autoBuff) : "无"}
            value={buffValue ?? ""}
            onChange={(event) => {
              const raw = event.target.value;
              const seconds = raw === "" ? null : clamp(Number(raw), 0, 120);
              if (weave) onWeave(entry.id, weave.id, { buffSeconds: seconds });
              else onGcd(entry.id, { buffSeconds: seconds });
            }}
          />
        </label>
        <button type="button" disabled={!!action.pet} onClick={() => (weave ? onMoveWeave(-1) : onMoveGcd(-1))}>
          前移
        </button>
        <button type="button" disabled={!!action.pet} onClick={() => (weave ? onMoveWeave(1) : onMoveGcd(1))}>
          后移
        </button>
        <button type="button" onClick={onRemove}>
          删除
        </button>
      </div>
    </footer>
  );
}

function insertWeave(entries: GcdEntry[], parentId: string, weave: WeaveEntry, beforeId: string | null) {
  return entries.map(entry => {
    if (entry.id !== parentId) return entry;
    const weaves = entry.weaves.slice();
    const index = beforeId ? weaves.findIndex(w => w.id === beforeId) : -1;
    weaves.splice(index < 0 ? weaves.length : index, 0, weave);
    return { ...entry, weaves };
  });
}

function WeavePosition({ plan, weave, onChange }: { plan: GcdPlan; weave: WeavePlan; onChange: (n: number | undefined) => void }) {
  const i = plan.weaves.indexOf(weave);
  const { min, max } = weave.action.pet ? { min: 0, max: round2(plan.weaveEnd - plan.time - WEAVE_MARGIN) }
    : weaveRange(plan, plan.weaves[i - 1], plan.weaves[i + 1], weave.lock);
  const current = round2(weave.time - plan.time);
  const [text, setText] = useState(current.toFixed(2));
  useEffect(() => setText(current.toFixed(2)), [current]);
  function commitTime() {
    const n = text.trim() ? Number(text) : NaN;
    const next = Number.isFinite(n) ? round2(clamp(n, min, max)) : current;
    setText(next.toFixed(2));
    if (max >= min && next !== current) onChange(next);
  }
  return <div className="weave-adjust">
    <label className="field">GCD 后（秒）
      <input type="number" step="0.01" min={min} max={max} value={text} disabled={max < min}
        onChange={e => setText(e.target.value)} onBlur={commitTime}
        onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />
    </label>
    <button type="button" aria-label="提前 0.01 秒" disabled={current <= min || max < min}
      onClick={() => onChange(round2(Math.max(min, current - 0.01)))}>−0.01</button>
    <button type="button" aria-label="推迟 0.01 秒" disabled={current >= max || max < min}
      onClick={() => onChange(round2(Math.min(max, current + 0.01)))}>+0.01</button>
    <button type="button" onClick={() => onChange(undefined)}>{weave.action.pet ? "自动位置" : "恢复居中"}</button>
  </div>;
}

function RepertoireInput({ value, onChange }: { value?: number[]; onChange: (gains: number[]) => void }) {
  const formatted = (value ?? []).join(", ");
  const [text, setText] = useState(formatted);
  useEffect(() => setText(formatted), [formatted]);
  return <label className="field">诗心触发（开歌后秒数）
    <input value={text} placeholder="如 3, 6, 12, 18" title="最多 4 次，留空表示没有触发"
      onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
      onBlur={() => {
        const gains = repertoireGains(text.trim().split(/[，,、\s]+/).filter(Boolean).map(Number));
        setText(gains.join(", "));
        if (formatted !== gains.join(", ")) onChange(gains);
      }} />
  </label>;
}

function canTakeAlt(entry: { actionId: string; alts?: string[] }, actionId: string) {
  const alts = entry.alts ?? [];
  return entry.actionId !== actionId && !alts.includes(actionId) && alts.length < 2;
}

function withAlt<T extends { actionId: string; alts?: string[] }>(entry: T, actionId: string): T {
  return { ...entry, alts: [...(entry.alts ?? []), actionId] };
}

function clamp(n: number, min: number, max: number) {
  if (Number.isNaN(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function defaultPrepullLead(existing: PrepullAbility[], lock: number, actions: Map<string, Action>, weaveLock: number) {
  const spans = existing.filter(item => !actions.get(item.actionId)?.pet)
    .map((item) => {
      const action = actions.get(item.actionId);
      const itemLock = action?.animationLock || weaveLock;
      const start = -item.lead;
      return { start, end: start + itemLock };
    })
    .sort((a, b) => a.start - b.start);
  let end = 0;
  for (let i = 0; i < spans.length + 1; i++) {
    const start = end - lock;
    const hit = spans.find((span) => start < span.end - 0.02 && end > span.start + 0.02);
    if (!hit) return clamp(round2(-start), 0, 30);
    end = hit.start;
  }
  return clamp(round2(lock - end), 0, 30);
}

function safeOpener(): GcdEntry[] {
  try {
    return paladinOpener();
  } catch {
    return [];
  }
}
