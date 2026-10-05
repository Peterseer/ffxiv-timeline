import type { Action, GcdEntry, PrepullAbility } from "../types";
import { castSpeedEffect } from "./buffs";

const EPS = 1e-4;

export function round2(n: number) {
  return Math.round(n * 100) / 100;
}

export function fmtTime(n: number) {
  const v = round2(n);
  const sign = v < 0 ? "-" : "";
  const abs = Math.abs(v).toFixed(2).replace(/\.?0+$/, "");
  return sign + abs;
}

export function isGcd(action: Action) {
  return action.category === "weaponskill" || action.category === "spell";
}

/**
 * 开怪前如果空等太久，画面上只留一段正常间隔，避免时间轴被拉得很长。
 * 真实按下时间仍显示在技能上方。开怪之后的时间不压缩。
 */
export function visualTimeScale(points: { time: number; footprint: number }[]): (time: number) => number {
  const footprintAt = new Map<number, number>();
  for (const point of points) {
    if (!(point.time < -EPS) || !(point.footprint > EPS)) continue;
    const time = round2(point.time);
    footprintAt.set(time, Math.max(footprintAt.get(time) ?? 0, point.footprint));
  }
  const anchors = [...footprintAt.keys()].sort((a, b) => a - b);
  anchors.push(0);
  const visual = anchors.map((time) => time);
  for (let index = anchors.length - 2; index >= 0; index--) {
    const realGap = anchors[index + 1] - anchors[index];
    const footprint = footprintAt.get(anchors[index]) ?? realGap;
    const visualGap = realGap > footprint + EPS ? footprint : realGap;
    visual[index] = visual[index + 1] - visualGap;
  }
  return (time: number) => {
    if (time >= anchors[anchors.length - 1] - EPS) {
      const last = anchors.length - 1;
      return visual[last] + (time - anchors[last]);
    }
    if (time <= anchors[0] + EPS) return visual[0] + (time - anchors[0]);
    let index = 0;
    while (index < anchors.length - 2 && time > anchors[index + 1] + EPS) index++;
    const start = anchors[index];
    const realGap = anchors[index + 1] - start;
    const visualGap = visual[index + 1] - visual[index];
    const into = time - start;
    if (into <= visualGap + EPS || realGap <= visualGap + EPS) return visual[index] + into;
    return visual[index + 1];
  };
}

/** A listed recast at or under this value is the skill's own GCD, not a separate cooldown. */
const GCD_RECAST_CEILING = 10;

export function gcdInterval(action: Action, weaponGcd: number, spellGcd: number) {
  const speed = action.category === "spell" ? spellGcd : weaponGcd;
  if (action.recast > 0 && action.recast <= GCD_RECAST_CEILING) {
    return round2(action.recast * (speed / 2.5));
  }
  return round2(speed);
}

export function castLength(action: Action, spellGcd: number, instant: boolean) {
  if (instant || action.cast <= 0 || action.category !== "spell") return 0;
  return round2(action.cast * (spellGcd / 2.5));
}

export type WeavePlan = {
  id: string;
  action: Action;
  faces: Action[];
  time: number;
  lock: number;
  clips: boolean;
};

export type GcdPlan = {
  entry: GcdEntry;
  action: Action;
  faces: Action[];
  index: number;
  time: number;
  span: number;
  /** 缩短之后实际用来排轴的咏唱 */
  cast: number;
  /** 没吃到咏唱缩短时的咏唱 */
  baseCast: number;
  windowStart: number;
  windowEnd: number;
  slots: number;
  weaves: WeavePlan[];
  clip: number;
};

export type PrepullPlan = {
  entry: PrepullAbility;
  action: Action;
  faces: Action[];
  /** 按下的时间，开怪前为负数 */
  time: number;
  lock: number;
};

export type BuffPlan = {
  key: string;
  label: string;
  start: number;
  end: number;
  party: boolean;
  color: string;
  icon: string;
  sourceId: string;
};

const BUFF_COLORS = ["#7eb6ff", "#e2b15a", "#d57ad8", "#73d6a4", "#ff8d6a", "#9eb6ff", "#f0d36a", "#7dceef"];

function facesOf(actions: Map<string, Action>, primary: Action, alts: string[] | undefined) {
  const extra = (alts ?? [])
    .map((id) => actions.get(id))
    .filter((action): action is Action => !!action && action.id !== primary.id);
  return [primary, ...extra];
}

/** Explicit lead is seconds before pull. Unset skills line up so the last cast finishes as the pull starts. */
function placePrepulls(drafts: { entry: GcdEntry; span: number }[], casts: number[]) {
  const times = drafts.map(() => 0);
  for (let i = drafts.length - 1; i >= 0; i--) {
    const lead = drafts[i].entry.lead;
    if (lead != null) {
      times[i] = -lead;
    } else if (i === drafts.length - 1) {
      times[i] = -(casts[i] > 0 ? casts[i] : 0);
    } else {
      times[i] = times[i + 1] - drafts[i].span;
    }
  }
  return times;
}

type TimingWindow = {
  kind: "fixed" | "percent" | "instant" | "hyperphantasia";
  sourceId: string;
  start: number;
  end: number;
  activeUntil: number;
  cut: number;
  factor: number;
  stacks: number | null;
  consumedAt: number | null;
};

function timingWindow(action: Action, sourceId: string, start: number, override: number | null): TimingWindow | null {
  if (override === 0) return null;
  const fixed = castSpeedEffect(action.descriptionCn);
  let kind: TimingWindow["kind"];
  let duration: number;
  let cut = 0, factor = 1, stacks: number | null = null;
  switch (action.cn) {
    case "黑魔纹": kind = "percent"; duration = 20; factor = 0.85; break;
    case "神速咏唱": kind = "percent"; duration = 15; factor = 0.8; break;
    case "星空构想": kind = "hyperphantasia"; duration = 30; factor = 0.75; stacks = 5; break;
    case "安魂祈祷":
    case "绝对统治": kind = "instant"; duration = 30; stacks = 4; break;
    default:
      if (!fixed) return null;
      kind = "fixed"; duration = fixed.duration; cut = fixed.cut;
  }
  duration = override ?? duration;
  if (duration <= 0) return null;
  const end = round2(start + duration);
  return {
    kind, sourceId, start: round2(start), end,
    activeUntil: kind === "hyperphantasia" ? round2(start + Math.min(duration, 20)) : end,
    cut, factor, stacks, consumedAt: null,
  };
}

function activateWindow(windows: TimingWindow[], action: Action, sourceId: string, start: number, override: number | null) {
  const window = timingWindow(action, sourceId, start, override);
  if (!window) return;
  for (const previous of windows) {
    if (previous.kind === window.kind && previous.activeUntil > window.start) {
      previous.activeUntil = window.start;
      previous.end = Math.min(previous.end, window.start);
    }
  }
  windows.push(window);
}

function timedGcd(action: Action, entry: GcdEntry, time: number, baseCast: number, baseSpan: number, windows: TimingWindow[]) {
  let factor = 1, cut = 0, instant = false;
  const consuming: TimingWindow[] = [];
  if (action.category === "spell") {
    for (const window of windows) {
      if (time < window.start - EPS || time >= window.activeUntil - EPS || window.stacks === 0) continue;
      if (window.kind === "fixed") cut = Math.max(cut, window.cut);
      if (window.kind === "percent") factor *= window.factor;
      if (window.kind === "instant") { instant = true; consuming.push(window); }
      if (window.kind === "hyperphantasia" && action.descriptionCn.includes("消耗1档绘灵幻景")) {
        consuming.push(window);
        // Instant paint spells spend a charge; only color spells and Star Prism gain speed.
        if (action.cn !== "神圣之白" && action.cn !== "彗星之黑") factor *= window.factor;
      }
    }
  }
  const cast = instant || entry.instant ? 0 : round2(Math.max(0, baseCast * factor - cut));
  const span = action.category === "spell" ? round2(baseSpan * factor) : baseSpan;
  const resolved = round2(time + cast);
  for (const window of consuming) {
    window.stacks = (window.stacks ?? 1) - 1;
    if (window.stacks === 0) { window.consumedAt = resolved; window.activeUntil = resolved; }
  }
  return { cast, span };
}

function simulateCasts(
  drafts: { entry: GcdEntry; action: Action; baseCast: number; span: number }[],
  previousCasts: number[], previousSpans: number[], prefix: number,
  actions: Map<string, Action>, weaveLock: number, prepullPlans: PrepullPlan[],
) {
  const preTimes = placePrepulls(
    drafts.slice(0, prefix).map((draft, index) => ({ entry: draft.entry, span: previousSpans[index] })),
    previousCasts.slice(0, prefix),
  );
  const windows: TimingWindow[] = [];
  for (const item of [...prepullPlans].sort((left, right) => left.time - right.time))
    activateWindow(windows, item.action, item.entry.id, item.time + item.lock, item.entry.buffSeconds);
  const gcds: GcdPlan[] = [], casts: number[] = [], spans: number[] = [];
  let cursor = 0, pullIndex = 0;
  for (let draftIndex = 0; draftIndex < drafts.length; draftIndex++) {
    const { entry, action, baseCast, span: baseSpan } = drafts[draftIndex];
    const time = round2(draftIndex < prefix ? preTimes[draftIndex] : Math.max(0, cursor));
    const { cast, span } = timedGcd(action, entry, time, baseCast, baseSpan, windows);
    casts.push(cast); spans.push(span);
    const windowStart = round2(time + cast);
    const naturalEnd = round2(time + span);
    const slots = weaveSlots(Math.max(0, naturalEnd - windowStart), weaveLock);
    let previousEnd = windowStart;
    const weaves: WeavePlan[] = [];
    for (const weave of entry.weaves) {
      const wAction = actions.get(weave.actionId);
      if (!wAction) continue;
      const lock = wAction.animationLock || weaveLock;
      const savedSlot = Number.isFinite(weave.slot) ? Math.max(0, Math.floor(weave.slot!)) : 0;
      // With two abilities, their order fills the two equal sections of the available interval.
      const slot = entry.weaves.length >= 2 ? weaves.length : savedSlot;
      const exceedsSlots = slot >= slots;
      const centeredStart = exceedsSlots ? naturalEnd : weaveSlotCenter(windowStart, naturalEnd, slots, slot) - lock / 2;
      const wTime = round2(Math.max(previousEnd, centeredStart));
      previousEnd = round2(wTime + lock);
      weaves.push({
        id: weave.id, action: wAction, faces: facesOf(actions, wAction, weave.alts),
        time: wTime, lock, clips: exceedsSlots || wTime + lock > naturalEnd + 0.02,
      });
      activateWindow(windows, wAction, weave.id, wTime + lock, weave.buffSeconds ?? null);
    }
    const clip = round2(Math.max(0, previousEnd - naturalEnd));
    const windowEnd = round2(naturalEnd + clip);
    cursor = Math.max(cursor, windowEnd);
    const index = time < -0.01 ? 0 : ++pullIndex;
    gcds.push({
      entry, action, faces: facesOf(actions, action, entry.alts), index,
      time, span, cast, baseCast, windowStart, windowEnd, slots, weaves, clip,
    });
  }
  return { gcds, windows, casts, spans };
}
/** Center of an evenly divided ability slot within the available GCD interval. */
export function weaveSlotCenter(start: number, end: number, slots: number, slot: number) {
  return start + (end - start) * (slot + 0.5) / slots;
}

export function weaveSlots(free: number, weaveLock: number) {
  if (free <= EPS || weaveLock <= 0) return 0;
  return Math.min(2, Math.floor((free + EPS) / weaveLock));
}

function planPrepulls(prepulls: PrepullAbility[], actions: Map<string, Action>, weaveLock: number): PrepullPlan[] {
  return prepulls.flatMap((entry) => {
    const action = actions.get(entry.actionId);
    if (!action || isGcd(action)) return [];
    const lock = action.animationLock || weaveLock;
    return [{ entry, action, faces: facesOf(actions, action, entry.alts), time: round2(-entry.lead), lock }];
  });
}

export function planTimeline(
  entries: GcdEntry[],
  actions: Map<string, Action>,
  weaponGcd: number,
  spellGcd: number,
  weaveLock: number,
  labelOf: (action: Action) => string,
  prepulls: PrepullAbility[] = [],
): { gcds: GcdPlan[]; buffs: BuffPlan[]; prepulls: PrepullPlan[] } {
  const prefix = (() => {
    let n = 0;
    while (n < entries.length && entries[n].prepull) n++;
    return n;
  })();

  const drafts: { entry: GcdEntry; action: Action; baseCast: number; span: number }[] = [];
  for (const entry of entries) {
    const action = actions.get(entry.actionId);
    if (!action || !isGcd(action)) continue;
    drafts.push({
      entry, action,
      baseCast: castLength(action, spellGcd, entry.instant),
      span: gcdInterval(action, weaponGcd, spellGcd),
    });
  }
  const prepullPlans = planPrepulls(prepulls, actions, weaveLock);
  let casts = drafts.map((draft) => draft.baseCast);
  let spans = drafts.map((draft) => draft.span);
  let result = simulateCasts(drafts, casts, spans, prefix, actions, weaveLock, prepullPlans);
  for (let pass = 0; pass < 8; pass++) {
    const stable = result.casts.every((cast, index) => Math.abs(cast - casts[index]) < 0.001)
      && result.spans.every((span, index) => Math.abs(span - spans[index]) < 0.001);
    if (stable) break;
    casts = result.casts; spans = result.spans;
    result = simulateCasts(drafts, casts, spans, prefix, actions, weaveLock, prepullPlans);
  }
  const { gcds, windows } = result;
  const buffs: BuffPlan[] = [];
  const colorOf = new Map<string, string>();
  let colorCursor = 0;
  const takeColor = (key: string) => {
    if (key === "medicated") return "#e2b15a";
    const existing = colorOf.get(key);
    if (existing) return existing;
    const color = BUFF_COLORS[colorCursor % BUFF_COLORS.length];
    colorCursor++;
    colorOf.set(key, color);
    return color;
  };

  const pushBuff = (sourceId: string, action: Action, override: number | null, start: number) => {
    if (override === 0) return;
    const info = action.buff;
    const duration = override ?? info?.duration ?? 0;
    if (duration <= 0) return;
    const key = action.category === "item" ? "medicated" : action.id;
    const timed = windows.find((window) => window.sourceId === sourceId);
    const endedByStacks = timed?.kind === "instant" && timed.consumedAt != null ? timed.consumedAt : null;
    buffs.push({
      key,
      label: labelOf(action),
      start: round2(start),
      end: round2(endedByStacks == null ? start + duration : Math.min(start + duration, endedByStacks)),
      party: info?.party ?? false,
      color: takeColor(key),
      icon: action.category === "item" ? "icons/medicated.png" : action.icon,
      sourceId,
    });
    if (timed?.kind === "hyperphantasia") {
      const hyperKey = action.id + "-hyperphantasia";
      buffs.push({
        key: hyperKey,
        label: labelOf(action) === action.en ? "Hyperphantasia" : "绘灵幻景",
        start: round2(start),
        end: round2(Math.min(timed.end, timed.consumedAt ?? timed.end)),
        party: false,
        color: takeColor(hyperKey),
        icon: action.icon,
        sourceId: sourceId + "-hyperphantasia",
      });
    }
  };

  for (const item of prepullPlans) {
    pushBuff(item.entry.id, item.action, item.entry.buffSeconds, item.time + item.lock);
  }
  for (const gcd of gcds) {
    const gcdReady = gcd.time + gcd.cast;
    pushBuff(gcd.entry.id, gcd.action, gcd.entry.buffSeconds, gcdReady);
    for (const weave of gcd.weaves) {
      const src = gcd.entry.weaves.find((w) => w.id === weave.id);
      pushBuff(weave.id, weave.action, src?.buffSeconds ?? null, weave.time + weave.lock);
    }
  }

  return { gcds, buffs, prepulls: prepullPlans };
}
