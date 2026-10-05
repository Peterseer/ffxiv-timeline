import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { toBlob } from "html-to-image";
import { Palette } from "./components/Palette";
import { Timeline } from "./components/Timeline";
import { actionMap, actionsForJob, buffLabel, displayName, jobById } from "./lib/actions";
import {
  downloadJson,
  libraryFile,
  loadLibrary,
  loadProject,
  loadRecent,
  mergeLibrary,
  normalizeProject,
  rememberRecent,
  removeTimeline,
  saveProject,
  timelineFile,
  upsertTimeline,
} from "./lib/storage";
import { paladinOpener } from "./lib/sample";
import { fmtTime, isGcd, planTimeline, round2 } from "./lib/timing";
import type { PrepullPlan } from "./lib/timing";
import type { Action, GcdEntry, InsertTarget, PrepullAbility, Project, Selection, SlotRef, WeaveEntry } from "./types";

type HistorySnap = { entries: GcdEntry[]; prepulls: PrepullAbility[] };

const GCD_PRESETS = [2.5, 2.45, 2.4, 2.14];

function blankProject(): Project {
  return {
    id: crypto.randomUUID(),
    title: "标准开场",
    jobId: "paladin",
    level: 100,
    patch: "金曦之遗辉 7.5",
    weaponGcd: 2.5,
    spellGcd: 2.5,
    linkSpellGcd: true,
    weaveLock: 0.7,
    lang: "cn",
    entries: [],
    prepulls: [],
  };
}

export function App() {
  const [project, setProject] = useState<Project>(() => loadProject() ?? { ...blankProject(), entries: safeOpener() });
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
  const [library, setLibrary] = useState<Project[]>(() => loadLibrary());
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
      ),
    [project.entries, project.prepulls, byId, project.weaponGcd, spellGcd, project.weaveLock, project.lang],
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

  useEffect(() => {
    saveProject(project);
  }, [project]);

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
      const lock = action.animationLock || project.weaveLock;
      const entry: PrepullAbility = {
        id: crypto.randomUUID(),
        actionId: action.id,
        lead: defaultPrepullLead(project.prepulls, lock, byId, project.weaveLock),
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
    if (!parentPlan || parentPlan.weaves.length >= parentPlan.slots) {
      notify("这个 GCD 间隔最多只能插入 " + (parentPlan?.slots ?? 0) + " 个能力技。");
      return;
    }
    const weave: WeaveEntry = { id: crypto.randomUUID(), actionId: action.id, buffSeconds: null, alts: [] };
    const entries = project.entries.map((entry) =>
      entry.id === parentId ? { ...entry, weaves: [...entry.weaves, weave] } : entry,
    );
    commit(entries);
    setSelection({ kind: "weave", id: weave.id, parentId });
    const parent = plan.gcds.find((item) => item.entry.id === parentId);
    if (parent) warnWeaveOverflow(parent, entries);
  }

  function warnWeaveOverflow(parent: ReturnType<typeof planTimeline>["gcds"][number], entries: GcdEntry[]) {
    const updated = planTimeline(
      entries, byId, project.weaponGcd, spellGcd, project.weaveLock,
      (action) => buffLabel(action, project.lang), project.prepulls,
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
    if (!parentPlan || parentPlan.weaves.length >= parentPlan.slots || target.slot >= parentPlan.slots) {
      notify("这个 GCD 间隔最多只能插入 " + (parentPlan?.slots ?? 0) + " 个能力技。");
      return;
    }
    const weave: WeaveEntry = { id: crypto.randomUUID(), actionId: action.id, slot: target.slot, buffSeconds: null, alts: [] };
    const entries = project.entries.map((entry) => {
      if (entry.id !== target.parentId) return entry;
      const weaves = entry.weaves.slice();
      const at = target.beforeWeaveId ? weaves.findIndex((item) => item.id === target.beforeWeaveId) : weaves.length;
      weaves.splice(at < 0 ? weaves.length : at, 0, weave);
      return { ...entry, weaves };
    });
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
        const next = index + dir;
        if (index < 0 || next < 0 || next >= entry.weaves.length) return entry;
        const weaves = entry.weaves.slice();
        const [item] = weaves.splice(index, 1);
        const neighborIndex = next < index ? next : next - 1;
        const neighbor = weaves[neighborIndex];
        const neighborSlot = neighbor?.slot;
        if (neighbor) weaves[neighborIndex] = { ...neighbor, slot: item.slot };
        weaves.splice(next, 0, { ...item, slot: neighborSlot });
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
      if (!parentPlan || target.slot >= parentPlan.slots || (!withinSameGcd && parentPlan.weaves.length >= parentPlan.slots)) {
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
      const weave: WeaveEntry = { id: moving.id, actionId: moving.actionId, slot: target.slot, alts: moving.alts, buffSeconds: moving.buffSeconds };
      const entries = project.entries.map((entry) => {
        if (entry.id !== target.parentId) return entry;
        const weaves = entry.weaves.slice();
        const at = target.beforeWeaveId ? weaves.findIndex((item) => item.id === target.beforeWeaveId) : weaves.length;
        weaves.splice(at < 0 ? weaves.length : at, 0, weave);
        return { ...entry, weaves };
      });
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
    const weave = { ...moving, slot: target.slot };
    const updated = entries.map((entry) => {
      if (entry.id !== target.parentId) return entry;
      const weaves = entry.weaves.slice();
      const at = target.beforeWeaveId ? weaves.findIndex((item) => item.id === target.beforeWeaveId) : weaves.length;
      weaves.splice(at < 0 ? weaves.length : at, 0, weave);
      return { ...entry, weaves };
    });
    if (JSON.stringify(updated) !== JSON.stringify(project.entries)) commit(updated);
    setSelection({ kind: "weave", id: weave.id, parentId: target.parentId });
  }

  function loadSample() {
    setJobsCollapsed(true);
    setProject({
      ...project,
      jobId: "paladin",
      level: 100,
      title: project.lang === "cn" ? "标准开场" : "Standard Opener",
      patch: "金曦之遗辉 7.5",
      weaponGcd: 2.5,
      spellGcd: 2.5,
      linkSpellGcd: true,
      entries: paladinOpener(),
      prepulls: [],
    });
    setSelection(null);
    notify("已载入骑士标准开场。");
  }

  function changeJob(jobId: string) {
    if (jobId === project.jobId) return;
    setJobsCollapsed(true);
    history.current.push({ entries: project.entries, prepulls: project.prepulls });
    setProject({ ...project, jobId, entries: [], prepulls: [] });
    setSelection(null);
    notify(`已换成${jobById(jobId).cn}，时间轴已清空。`);
  }

  function remember(next: Project) {
    setJobsCollapsed(true);
    setProject(next);
    setLibrary(upsertTimeline(next));
    setSelection(null);
    setAltTarget(null);
  }

  function saveOne() {
    setLibrary(upsertTimeline(project));
    downloadJson(`${project.title || "时间轴"}.json`, timelineFile(project));
    notify(`已保存「${project.title || "未命名"}」。`);
  }

  function saveAsNew() {
    const next = { ...project, id: crypto.randomUUID() };
    setProject(next);
    setLibrary(upsertTimeline(next));
    downloadJson(`${next.title || "时间轴"}.json`, timelineFile(next));
    notify("已另存为一条新时间轴。");
  }

  function openFromLibrary(id: string) {
    const found = library.find((item) => item.id === id);
    if (!found) return;
    setJobsCollapsed(true);
    setAltTarget(null);
    setProject(found);
    setSelection(null);
    notify(`已加载「${found.title || "未命名"}」。`);
  }

  function deleteFromLibrary() {
    setLibrary(removeTimeline(project.id));
    notify("已从时间轴库移除。当前编辑内容还在。");
  }

  function saveWholeLibrary() {
    const next = upsertTimeline(project);
    setLibrary(next);
    downloadJson("时间轴库.json", libraryFile(next));
    notify(`已保存时间轴库，共 ${next.length} 条。`);
  }

  async function onImportOne(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const data = JSON.parse(await file.text()) as { kind?: string; timeline?: unknown; timelines?: unknown[] };
      if (data?.kind === "ffxiv-timeline-library" && Array.isArray(data.timelines)) {
        const merged = mergeLibrary(data.timelines);
        setLibrary(merged.library);
        notify(`这个文件是时间轴库，已导入，库里现在有 ${merged.total} 条。`);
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
      const merged = mergeLibrary(list);
      setLibrary(merged.library);
      notify(`已导入时间轴库，新增 ${merged.added} 条，一共 ${merged.total} 条。`);
    } catch {
      notify("文件读不出来。");
    }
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
  const selectedWeave = selection?.kind === "weave" ? selectedPlan?.weaves.find((weave) => weave.id === selection.id) : undefined;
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
        <div className="field">
          战技 GCD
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
            魔法 GCD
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
            <button type="button" onClick={saveOne}>
              保存时间轴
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
              保存时间轴库
            </button>
            <button type="button" onClick={() => libraryFileRef.current?.click()}>
              导入时间轴库
            </button>
            <input ref={oneFileRef} type="file" accept="application/json,.json" hidden onChange={onImportOne} />
            <input ref={libraryFileRef} type="file" accept="application/json,.json" hidden onChange={onImportLibrary} />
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
            weaveId={selectedWeave?.id}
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
  weaveId,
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
  weaveId?: string;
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
    return <footer className="inspector empty">选中时间轴上的技能后，可以改开怪前的时间、即时咏唱，或者关掉它的强化线。Delete 删除，Ctrl+Z 撤销。</footer>;
  }
  const weave = weaveId ? plan.weaves.find((item) => item.id === weaveId) : undefined;
  const entry = plan.entry;
  const name = displayName(action, project.lang);
  const cast = plan.cast;
  const free = Math.max(0, plan.span - cast);
  const slots = plan.slots;
  const buffValue = weave ? entry.weaves.find((item) => item.id === weave.id)?.buffSeconds : entry.buffSeconds;
  const autoBuff = action.buff?.duration ?? 0;

  return (
    <footer className="inspector">
      <div>
        <strong>{name}</strong>
        <p>
          {cast > 0
            ? `咏唱 ${fmtTime(cast)}s，这一段 GCD 实际间隔 ${fmtTime(plan.span)}s。咏唱时不能插能力技，结束后还剩 ${fmtTime(free)}s，最多 ${slots} 个。`
            : isGcd(action)
              ? `即时 GCD，间隔 ${fmtTime(plan.span)}s。最多 ${slots} 个能力技。已插入 ${plan.weaves.length} 个。`
              : `插在这个 GCD 里，硬直 ${fmtTime(weave?.lock ?? project.weaveLock)}s。${weave?.clips ? "它超出了窗口，后面的技能会被挤后。" : "窗口还能放下它。"}`}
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
        {isGcd(action) && action.category === "spell" && (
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
        <button type="button" onClick={() => (weave ? onMoveWeave(-1) : onMoveGcd(-1))}>
          前移
        </button>
        <button type="button" onClick={() => (weave ? onMoveWeave(1) : onMoveGcd(1))}>
          后移
        </button>
        <button type="button" onClick={onRemove}>
          删除
        </button>
      </div>
    </footer>
  );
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
  const spans = existing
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
