import type { Action, GcdEntry, PrepullAbility, WeaveEntry } from "../types";
import { castSpeedEffect, chargedCasts } from "./buffs";
import type { ChargedCast } from "./buffs";
import { hasteTime, JobSpeed, passiveHaste } from "./haste";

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
  return !action.pet && (action.category === "weaponskill" || action.category === "spell"
    || action.fixedGcd != null || action.usesWeaponskillGcd === true);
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

export function gcdInterval(action: Action, weaponGcd: number, spellGcd: number, level = 100) {
  if (action.fixedGcd != null) return action.fixedGcd;
  const speed = action.category === "spell" ? spellGcd : weaponGcd;
  const recast = !action.usesWeaponskillGcd && action.recast > 0 && action.recast <= GCD_RECAST_CEILING ? action.recast : 2.5;
  return hasteTime(round2(recast * speed / 2.5), passiveHaste(action.jobId, level));
}

export function castLength(action: Action, speedGcd: number, instant: boolean, level = 100) {
  if (instant || action.cast <= 0 || !isGcd(action)) return 0;
  return hasteTime(round2(action.cast * speedGcd / 2.5), passiveHaste(action.jobId, level));
}

export type WeavePlan = {
  id: string;
  action: Action;
  faces: Action[];
  time: number;
  lock: number;
  slot: number;
  clips: boolean;
};

export type GcdPlan = {
  entry: GcdEntry;
  action: Action;
  faces: Action[];
  index: number;
  canDelayPull: boolean;
  time: number;
  span: number;
  /** 缩短之后实际用来排轴的咏唱 */
  cast: number;
  /** 没吃到咏唱缩短时的咏唱 */
  baseCast: number;
  windowStart: number;
  windowEnd: number;
  /** The next scheduled GCD before any overflow from legacy entries. */
  weaveEnd: number;
  slots: number;
  weaves: WeavePlan[];
  pets: WeavePlan[];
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
  kind: "fixed" | "percent" | "instant" | "hyperphantasia" | ChargedCast["name"];
  sourceId: string;
  start: number;
  end: number;
  activeUntil: number;
  cut: number;
  factor: number;
  stacks: number | null;
  consumedAt: number | null;
};

function timingWindow(action: Action, sourceId: string, press: number, lock: number, override: number | null): TimingWindow | null {
  const charged = chargedCasts[action.en];
  if (override === 0 && !charged) return null;
  const start = charged ? press : round2(press + lock);
  const fixed = castSpeedEffect(action.descriptionCn);
  let kind: TimingWindow["kind"];
  let duration: number;
  let cut = 0, factor = 1, stacks: number | null = null;
  if (charged) {
    kind = charged.name; duration = charged.duration; stacks = charged.stacks;
  } else {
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
  }
  if (override != null && override > 0) duration = override;
  if (duration <= 0) return null;
  const end = round2(start + duration);
  return {
    kind, sourceId, start: round2(start), end,
    activeUntil: kind === "hyperphantasia" ? round2(start + Math.min(duration, 20)) : end,
    cut, factor, stacks, consumedAt: null,
  };
}

function activateWindow(windows: TimingWindow[], action: Action, sourceId: string, press: number, lock: number, override: number | null) {
  const window = timingWindow(action, sourceId, press, lock, override);
  if (!window) return;
  for (const previous of windows) {
    if (previous.kind !== window.kind) continue;
    const [earlier, later] = previous.start <= window.start ? [previous, window] : [window, previous];
    earlier.activeUntil = Math.min(earlier.activeUntil, later.start);
    earlier.end = Math.min(earlier.end, later.start);
  }
  windows.push(window);
}

const accelerationSpells = new Set(["Verthunder", "Verthunder III", "Veraero", "Veraero III", "Scatter", "Impact"]);

function timedGcd(action: Action, entry: GcdEntry, time: number, baseCast: number, baseSpan: number, windows: TimingWindow[]) {
  let factor = 1, cut = 0, instant = false;
  const consuming: TimingWindow[] = [];
  let nextCast: TimingWindow | undefined;
  let priority = Infinity;
  if (action.category === "spell") {
    for (const window of windows) {
      if (time < window.start - EPS || time >= window.activeUntil - EPS || window.stacks === 0) continue;
      if (window.kind === "fixed") cut = Math.max(cut, window.cut);
      if (window.kind === "percent") factor *= window.factor;
      if (window.kind === "instant") { instant = true; consuming.push(window); }
      const charged = chargedCasts[window.kind];
      if (charged && charged.priority < priority && (window.kind !== "Acceleration" || accelerationSpells.has(action.en))) {
        nextCast = window;
        priority = charged.priority;
      }
      if (window.kind === "hyperphantasia" && action.descriptionCn.includes("消耗1档绘灵幻景")) {
        consuming.push(window);
        // Instant paint spells spend a charge; only color spells and Star Prism gain speed.
        if (action.cn !== "神圣之白" && action.cn !== "彗星之黑") factor *= window.factor;
      }
    }
  }
  let cast = instant || entry.instant ? 0 : round2(Math.max(0, baseCast * factor - cut));
  if (cast > 0 && nextCast) {
    cast = 0;
    consuming.push(nextCast);
  }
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
  actions: Map<string, Action>, weaveLock: number, prepullPlans: PrepullPlan[], level: number,
) {
  const preTimes = placePrepulls(
    drafts.slice(0, prefix).map((draft, index) => ({ entry: draft.entry, span: previousSpans[index] })),
    previousCasts.slice(0, prefix),
  );
  const windows: TimingWindow[] = [];
  const speed = new JobSpeed(level);
  for (const item of [...prepullPlans].sort((left, right) => left.time - right.time)) {
    activateWindow(windows, item.action, item.entry.id, item.time, item.lock, item.entry.buffSeconds);
    speed.ability(item.action, round2(item.time + item.lock), item.entry);
  }
  const gcds: GcdPlan[] = [], casts: number[] = [], spans: number[] = [];
  const opener = drafts[prefix];
  const adjustableOpener = opener?.action.category === "weaponskill" && opener.baseCast === 0;
  const pullDelay = adjustableOpener ? Math.max(0, opener.entry.pullDelay ?? 0) : 0;
  let cursor = 0, pullIndex = 0;
  let abilityReady = -Infinity;
  for (let draftIndex = 0; draftIndex < drafts.length; draftIndex++) {
    const { entry, action, baseCast, span: baseSpan } = drafts[draftIndex];
    const canDelayPull = draftIndex === prefix && adjustableOpener;
    const time = round2(draftIndex < prefix ? preTimes[draftIndex] : Math.max(0, cursor) + (canDelayPull ? pullDelay : 0));
    const haste = speed.at(action, time);
    const { cast, span } = timedGcd(action, entry, time, hasteTime(baseCast, haste), hasteTime(baseSpan, haste), windows);
    casts.push(cast); spans.push(span);
    const castEnd = round2(time + cast);
    const windowStart = Math.max(castEnd, abilityReady);
    const naturalEnd = round2(time + span);
    speed.gcd(action, entry.id, time, castEnd);
    const weaveEnd = round2(preTimes[draftIndex + 1] ?? (draftIndex === prefix - 1 && opener ? Math.max(0, naturalEnd) + pullDelay : naturalEnd));
    const slots = action.fixedGcd === 0.5 ? 0 : weaveSlots(weaveEnd - windowStart, weaveLock);
    const latest = round2(weaveEnd - WEAVE_MARGIN);
    let previousEnd = windowStart;
    let occupiedUntil = Math.max(castEnd, naturalEnd);
    const weaves: WeavePlan[] = [];
    const pets: WeavePlan[] = [];
    const players: { weave: WeaveEntry; action: Action; lock: number }[] = [];
    for (const w of entry.weaves) {
      const a = actions.get(w.actionId);
      if (!a) continue;
      if (a.pet) {
        const offset = w.offset ?? (pets.length + 1) * 0.3;
        pets.push({ id: w.id, action: a, faces: facesOf(actions, a, w.alts), time: round2(Math.max(time, Math.min(time + offset, latest))), lock: 0, slot: -1, clips: false });
      } else players.push({ weave: w, action: a, lock: a.animationLock || weaveLock });
    }
    for (const [i, { weave, action: wAction, lock }] of players.entries()) {
      const savedSlot = Math.min(Math.max(0, slots - 1), Math.max(0, Math.floor(weave.slot ?? 0)));
      const slot = players.length >= 2 ? i : savedSlot;
      const exceedsSlots = slot >= slots;
      let desired = exceedsSlots ? weaveEnd : weaveSlotCenter(windowStart, weaveEnd, slots, slot) - lock / 2;
      if (!exceedsSlots) {
        if (weave.offset != null) desired = time + weave.offset;
        let maximum = latest;
        const next = players[i + 1]?.weave;
        if (next && i + 1 < slots) maximum = Math.min(latest, next.offset != null ? time + next.offset : latest) - lock;
        desired = Math.min(desired, maximum);
      }
      const wTime = round2(Math.max(previousEnd, desired));
      previousEnd = round2(wTime + lock);
      const shortWindow = cast > 0 && naturalEnd - windowStart < lock - EPS;
      const clips = exceedsSlots || wTime > latest + EPS || (shortWindow && previousEnd > naturalEnd + EPS);
      // Keep the manual 0.25s cutoff. A cast tail shorter than one lock
      // unavoidably delays the next GCD, even at its earliest legal press.
      if (clips) occupiedUntil = Math.max(occupiedUntil, previousEnd);
      const displaySlot = slots > 1 && players.length === 1 && weave.offset != null
        ? Math.min(slots - 1, Math.floor((wTime + lock / 2 - windowStart) / (weaveEnd - windowStart) * slots))
        : slot;
      weaves.push({
        id: weave.id, action: wAction, faces: facesOf(actions, wAction, weave.alts),
        time: wTime, lock, slot: displaySlot, clips,
      });
      activateWindow(windows, wAction, weave.id, wTime, lock, weave.buffSeconds ?? null);
      speed.ability(wAction, previousEnd, weave);
    }
    if (weaves.length) abilityReady = previousEnd;
    const clip = round2(Math.max(0, occupiedUntil - naturalEnd));
    const windowEnd = round2(naturalEnd + clip);
    cursor = Math.max(cursor, windowEnd);
    const index = time < -0.01 ? 0 : ++pullIndex;
    gcds.push({
      entry, action, faces: facesOf(actions, action, entry.alts), index, canDelayPull,
      time, span, cast, baseCast, windowStart, windowEnd, weaveEnd, slots, weaves, pets, clip,
    });
  }
  return { gcds, windows, casts, spans, speed };
}
export const WEAVE_MARGIN = 0.25;

/** Allowed press times, in seconds from the parent GCD, between two neighbours. */
export function weaveRange(plan: GcdPlan, before?: WeavePlan, after?: WeavePlan, lock = 0) {
  const min = Math.max(plan.windowStart, before ? before.time + before.lock : plan.windowStart);
  const max = Math.min(plan.weaveEnd - WEAVE_MARGIN, after ? after.time - lock : Infinity);
  return { min: round2(min - plan.time), max: round2(max - plan.time) };
}

/** Pick the nearest legal gap; do not move an already placed neighbour during a drag. */
export function weaveDrop(plan: GcdPlan, desired: number, lock: number, movingId?: string) {
  const others = plan.weaves.filter(w => w.id !== movingId);
  if (others.length >= plan.slots) return null;
  let best: { offset: number; beforeWeaveId: string | null } | null = null;
  for (let i = 0; i <= others.length; i++) {
    const { min, max } = weaveRange(plan, others[i - 1], others[i], lock);
    if (max < min) continue;
    const offset = round2(Math.max(min, Math.min(max, desired)));
    if (!best || Math.abs(offset - desired) < Math.abs(best.offset - desired)) {
      best = { offset, beforeWeaveId: others[i]?.id ?? null };
    }
  }
  return best;
}
/** Center of an evenly divided ability slot within the available GCD interval. */
export function weaveSlotCenter(start: number, end: number, slots: number, slot: number) {
  return start + (end - start) * (slot + 0.5) / slots;
}

export function weaveSlots(free: number, weaveLock: number) {
  if (free + EPS < WEAVE_MARGIN || weaveLock <= 0) return 0;
  return Math.max(1, Math.min(2, Math.floor((free + EPS) / weaveLock)));
}

function planPrepulls(prepulls: PrepullAbility[], actions: Map<string, Action>, weaveLock: number): PrepullPlan[] {
  return prepulls.flatMap((entry) => {
    const action = actions.get(entry.actionId);
    if (!action || isGcd(action)) return [];
    const lock = action.pet ? 0 : action.animationLock || weaveLock;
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
  level = 100,
): { gcds: GcdPlan[]; buffs: BuffPlan[]; prepulls: PrepullPlan[] } {
  const drafts: { entry: GcdEntry; action: Action; baseCast: number; span: number }[] = [];
  for (const entry of entries) {
    const action = actions.get(entry.actionId);
    if (!action || !isGcd(action)) continue;
    drafts.push({
      entry, action,
      baseCast: castLength(action, action.category === "spell" ? spellGcd : weaponGcd, entry.instant, level),
      span: gcdInterval(action, weaponGcd, spellGcd, level),
    });
  }
  const firstPostPull = drafts.findIndex(d => !d.entry.prepull);
  const prefix = firstPostPull < 0 ? drafts.length : firstPostPull;
  const prepullPlans = planPrepulls(prepulls, actions, weaveLock);
  let casts = drafts.map((draft) => draft.baseCast);
  let spans = drafts.map((draft) => draft.span);
  let result = simulateCasts(drafts, casts, spans, prefix, actions, weaveLock, prepullPlans, level);
  for (let pass = 0; pass < 8; pass++) {
    const stable = result.casts.every((cast, index) => Math.abs(cast - casts[index]) < 0.001)
      && result.spans.every((span, index) => Math.abs(span - spans[index]) < 0.001);
    if (stable) break;
    casts = result.casts; spans = result.spans;
    result = simulateCasts(drafts, casts, spans, prefix, actions, weaveLock, prepullPlans, level);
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
    const castBuff = timed && (timed.kind === "instant" || chargedCasts[timed.kind]);
    const startAt = castBuff ? timed.start : start;
    buffs.push({
      key,
      label: labelOf(action),
      start: round2(startAt),
      end: round2(castBuff ? Math.min(timed.end, timed.consumedAt ?? timed.end) : startAt + duration),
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
  const hasteSources = new Set(result.speed.buffs.map(b => b.sourceId));
  for (const gcd of gcds) {
    const gcdReady = gcd.time + gcd.cast;
    if (!hasteSources.has(gcd.entry.id)) pushBuff(gcd.entry.id, gcd.action, gcd.entry.buffSeconds, gcdReady);
    for (const weave of [...gcd.weaves, ...gcd.pets]) {
      const src = gcd.entry.weaves.find((w) => w.id === weave.id);
      pushBuff(weave.id, weave.action, src?.buffSeconds ?? null, weave.time + weave.lock);
    }
  }

  for (const b of result.speed.buffs) {
    const source = gcds.find(g => g.entry.id === b.sourceId);
    if (!source || source.entry.buffSeconds === 0) continue;
    buffs.push({
      sourceId: b.sourceId + "-haste", key: b.en, icon: b.icon, party: false, color: takeColor(b.en),
      start: round2(b.start), end: round2(Math.min(b.end, b.start + (source.entry.buffSeconds ?? 40))),
      label: labelOf(source.action) === source.action.en ? b.en : b.cn,
    });
  }
  return { gcds, buffs, prepulls: prepullPlans };
}
