import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, RefObject } from "react";
import { jobById, displayName } from "../lib/actions";
import { dragKind, readActionDrag } from "../lib/drag";
import { fmtTime, isGcd, round2, visualTimeScale, weaveDrop, weaveSlotCenter, WEAVE_MARGIN } from "../lib/timing";
import type { BuffPlan, GcdPlan, PrepullPlan } from "../lib/timing";
import type { Action, InsertTarget, Lang, Project, Selection, SlotRef } from "../types";

type Props = {
  project: Project;
  plans: GcdPlan[];
  prepulls: PrepullPlan[];
  buffs: BuffPlan[];
  selection: Selection;
  altTarget: Selection;
  pxPerSec: number;
  cardRef: RefObject<HTMLDivElement | null>;
  onSelect: (selection: Selection) => void;
  onContext: (point: { x: number; y: number }, target: SlotRef) => void;
  onReorder: (from: SlotRef, to: InsertTarget) => void;
  dragAction: Action | null;
  onInsert: (actionId: string, target: InsertTarget | null) => void;
};

const PAD = 48;
const ICON = 90;
const BUFF_TOP = 510;
const BUFF_ARROW_TAIL = 24;

export function Timeline({
  project,
  plans,
  prepulls,
  buffs,
  selection,
  altTarget,
  pxPerSec,
  cardRef,
  onSelect,
  onContext,
  onReorder,
  dragAction,
  onInsert,
}: Props) {
  const job = jobById(project.jobId);
  const lang = project.lang;
  const drag = useRef<SlotRef | null>(null);
  const gcdGrabOffset = useRef(0);
  const sourceAction = useRef<Action | null>(null);
  const pan = useRef<{ x: number; left: number; scroller: HTMLElement } | null>(null);
  const lastPositions = useRef(new Map<string, number>());
  const [preview, setPreview] = useState<{ target: InsertTarget | null; x: number; y: number; label: string } | null>(null);
  const [internalKind, setInternalKind] = useState<"gcd" | "ability" | null>(null);

  useEffect(() => {
    const move = (event: MouseEvent) => {
      const state = pan.current;
      if (!state) return;
      state.scroller.scrollLeft = state.left - (event.clientX - state.x);
    };
    const up = (event: MouseEvent) => {
      if (event.button !== 1 || !pan.current) return;
      pan.current.scroller.classList.remove("is-panning");
      pan.current = null;
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, []);

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const next = new Map<string, number>();
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card.querySelectorAll<HTMLElement>("[data-slot-id]").forEach((node) => {
      const id = node.dataset.slotId;
      const left = Number.parseFloat(node.style.left);
      if (!id || !Number.isFinite(left)) return;
      next.set(id, left);
      if (reduceMotion) return;
      const previous = lastPositions.current.get(id);
      if (previous != null && Math.abs(previous - left) > 1) {
        node.animate([
          { transform: "translateX(calc(-50% + " + (previous - left) + "px))" },
          { transform: "translateX(-50%)" },
        ], { duration: 190, easing: "cubic-bezier(0.23,1,0.32,1)" });
      } else if (previous == null) {
        node.animate([
          { opacity: 0, transform: "translateX(-50%) scale(0.9)" },
          { opacity: 1, transform: "translateX(-50%) scale(1)" },
        ], { duration: 160, easing: "cubic-bezier(0.23,1,0.32,1)" });
      }
    });
    lastPositions.current = next;
  }, [plans, prepulls, cardRef]);

  function onMiddlePan(event: ReactMouseEvent) {
    if (event.button !== 1) return;
    const scroller = (event.currentTarget as HTMLElement).closest(".stage-scroll");
    if (!(scroller instanceof HTMLElement)) return;
    event.preventDefault();
    pan.current = { x: event.clientX, left: scroller.scrollLeft, scroller };
    scroller.classList.add("is-panning");
  }

  const layout = useMemo(() => {
    const scale = visualTimeScale([
      ...plans
        .filter((plan) => plan.time < -0.01)
        .map((plan) => ({ time: plan.time, footprint: Math.max(plan.span, plan.windowEnd - plan.time) })),
      ...prepulls.map((item) => ({ time: item.time, footprint: project.weaponGcd })),
    ]);
    const actionTimes = [
      ...plans.flatMap((plan) => [
        plan.time, plan.windowEnd,
        ...plan.weaves.map((weave) => weave.time + weave.lock),
        ...plan.pets.map((pet) => pet.time),
      ]),
      ...prepulls.flatMap((item) => [item.time, item.time + item.lock]),
    ];
    const firstTime = actionTimes.reduce((first, time) => Math.min(first, time), 0);
    const actionEnd = round2(actionTimes.reduce((last, time) => Math.max(last, time), actionTimes[0] ?? 0));
    const minT = scale(firstTime) - 0.35;
    const pullX = PAD + (scale(0) - minT) * pxPerSec;
    const opener = plans.find(plan => plan.canDelayPull);
    // Reserve the icon's left half at pull. An edited delay still moves the entire rotation to scale.
    const pullGap = opener ? Math.max(0, ICON / 2 + 8 - (opener.time - (opener.entry.pullDelay ?? 0)) * pxPerSec) : 0;
    const x = (time: number) => PAD + (scale(time) - minT) * pxPerSec + (time >= 0 ? pullGap : 0);
    const width = Math.max(720, Math.ceil(x(Math.max(0, actionEnd)) + ICON / 2 + PAD));
    return { x, pullX, actionEnd, width, rows: packBuffs(buffs) };
  }, [plans, prepulls, buffs, pxPerSec, project.weaponGcd]);

  const draggingAbility = (!!dragAction && !isGcd(dragAction)) || internalKind === "ability";

  function activeKind(event: ReactDragEvent): "gcd" | "ability" | null {
    return dragKind(event.dataTransfer, dragAction) || internalKind;
  }

  function locate(event: ReactDragEvent, kind: "gcd" | "ability") {
    const canvas = event.currentTarget as HTMLElement;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width / canvas.offsetWidth || 1;
    const scaleY = rect.height / canvas.offsetHeight || 1;
    const x = (event.clientX - rect.left) / scaleX;
    const y = (event.clientY - rect.top) / scaleY;
    const pullX = layout.pullX;
    if (kind === "gcd") {
      if (y < 295 || y > 490) return { target: null, x, y: 350, label: "请拖到 GCD 时间轴" };
      const prepull = x < pullX;
      const opener = drag.current?.kind === "gcd" ? plans.find(p => p.canDelayPull && p.entry.id === drag.current?.id) : undefined;
      if (opener && !prepull && x < layout.x(opener.windowEnd)) {
        const baseTime = round2(opener.time - (opener.entry.pullDelay ?? 0));
        const baseX = layout.x(baseTime);
        const seconds = Math.max(0, round2((x - gcdGrabOffset.current - baseX) / pxPerSec));
        return { target: { kind: "pull-delay", id: opener.entry.id, seconds } as InsertTarget,
          x: baseX + seconds * pxPerSec, y: 350, label: "起手 · " + fmtTime(baseTime + seconds) + "s" };
      }
      const region = plans.filter((plan) => plan.entry.prepull === prepull);
      const before = region.find((plan) => x <= layout.x(plan.time) + ICON * 0.25);
      const beforeId = before?.entry.id ?? (prepull ? plans.find((plan) => !plan.entry.prepull)?.entry.id ?? null : null);
      const marker = before ? layout.x(before.time) - ICON * 0.64 : prepull ? pullX - ICON * 0.64 :
        plans.length ? layout.x(plans[plans.length - 1].time + plans[plans.length - 1].span) : pullX;
      return { target: { kind: "gcd-place", beforeId, prepull } as InsertTarget, x: marker, y: 350, label: prepull ? "插入开怪前 GCD" : "插入此处 GCD" };
    }
    if (y < 115 || y > 330) return { target: null, x, y: 267, label: "请拖到能力技空位" };
    const source = sourceAction.current ?? dragAction;
    const parent = plans.find(plan => {
      const left = layout.x(plan.time);
      const right = layout.x(plan.weaveEnd);
      return x >= left && x < right;
    });
    if (x < pullX && !parent) {
      const lead = Math.max(0, Math.min(30, (pullX - x) / pxPerSec));
      return { target: { kind: "prepull-ability", lead } as InsertTarget, x, y: 267, label: "开怪前能力技" };
    }
    if (!parent) return { target: null, x, y: 267, label: plans.length ? "超出能力技窗口" : "请先放置 GCD" };
    if (source?.pet) {
      const width = layout.x(parent.weaveEnd) - layout.x(parent.time);
      const offset = round2(Math.max(0, Math.min(parent.weaveEnd - parent.time - WEAVE_MARGIN,
        (x - layout.x(parent.time)) / width * (parent.weaveEnd - parent.time))));
      return { target: { kind: "weave", parentId: parent.entry.id, beforeWeaveId: null, slot: 0, offset } as InsertTarget,
        x: layout.x(parent.time + offset), y: 190, label: "召唤兽 · " + fmtTime(parent.time + offset) + "s" };
    }
    if (!parent.slots) return { target: null, x, y: 267, label: "这个间隔没有能力技空位" };
    const cells = abilityCells(parent, plans[plans.indexOf(parent) + 1], layout.x);
    const lock = source?.animationLock || project.weaveLock;
    const axis = weaveAxis(parent, cells, lock);
    const latest = parent.weaveEnd - WEAVE_MARGIN;
    if (cells.slotWidth < 1 || x < layout.x(parent.windowStart) ||
        x > Math.max(layout.x(latest), axis.toX(latest - parent.time)) + 0.5)
      return { target: null, x, y: 267, label: "超出能力技窗口" };
    const place = weaveDrop(parent, axis.toOffset(x), lock, drag.current?.id);
    if (!place) return { target: null, x, y: 267, label: "这个间隔没有足够的空位" };
    const marker = axis.toX(place.offset);
    const slot = Math.max(0, Math.min(parent.slots - 1, Math.floor((marker - cells.left) / cells.slotWidth)));
    const target: InsertTarget = { kind: "weave", parentId: parent.entry.id, slot, ...place };
    return { target, x: marker, y: 267, label: "插入 · " + fmtTime(parent.time + place.offset) + "s" };

  }

  function clearDrag() {
    drag.current = null;
    sourceAction.current = null;
    setInternalKind(null);
    setPreview(null);
  }

  return (
    <div
      className="timeline-card"
      ref={cardRef}

      onMouseDownCapture={onMiddlePan}
      onAuxClick={(event) => {
        if (event.button === 1) event.preventDefault();
      }}
    >
      <header className="card-head">
        <img className="job-mark" src={"/icons/job-marks/" + job.id + ".png"} alt="" width={140} height={140} />
        <div className="card-copy">
          <div className="card-title-text">{project.title || "未命名"}</div>
          <div className="card-meta">
            <span className="card-sub">{lang === "cn" ? job.cn : job.en} LV.{project.level}</span>
            <span className="card-rule" />
            <span className="card-patch">{project.patch}</span>
          </div>
        </div>
      </header>

      <div
        className={"canvas" + (internalKind || dragAction ? " is-dragging" : "")}
        style={{ width: layout.width, height: canvasHeight(layout.rows.length) }}
        onDragOver={(event) => {
          const kind = activeKind(event);
          if (!kind) return;
          event.preventDefault();
          const next = locate(event, kind);
          event.dataTransfer.dropEffect = next.target ? (drag.current ? "move" : "copy") : "none";
          setPreview((previous) => previous?.label === next.label && previous?.x === next.x && previous?.target && next.target && JSON.stringify(previous.target) === JSON.stringify(next.target) ? previous : next);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPreview(null);
        }}
        onDrop={(event) => {
          const kind = activeKind(event);
          if (!kind) return;
          event.preventDefault();
          const target = locate(event, kind).target;
          const from = drag.current;
          const actionId = readActionDrag(event.dataTransfer, dragAction);
          clearDrag();
          if (!target) return;
          if (from) onReorder(from, target);
          else if (actionId) onInsert(actionId, target);
        }}

      >
        {preview && <div className={"drop-preview" + (preview.target ? " is-valid" : " is-invalid")} style={{ transform: "translate3d(" + preview.x + "px," + preview.y + "px,0)" }}><span className="drop-preview-line" /><span className="drop-preview-label">{preview.target ? "✓ " : "× "}{preview.label}</span></div>}
        <div className="pull" style={{ left: layout.pullX }}>
          <span>{lang === "cn" ? "开怪" : "Pull"}</span>
        </div>

        {plans.map((plan, planIndex) => {
          const next = plans[planIndex + 1];
          const bar = intervalBar(plan, next, layout.x);
          if (!bar) return null;
          const cells = abilityCells(plan, next, layout.x);
          return (
            <span key={bar.key} className="gcd-bar" style={{ left: bar.left, width: bar.width }} title={bar.castNote}>
              {bar.castWidth > 1 && <span className="cast-fill" style={{ width: bar.castWidth }} />}
              {Array.from({ length: Math.max(0, plan.slots - 1) }, (_, index) =>
                cells.left + cells.slotWidth * (index + 1) - bar.left)
                .filter((position) => position > 3 && position < bar.width - 3)
                .map((position, index) => <span key={index} className="gcd-divider" style={{ left: position }} />)}
            </span>
          );
        })}

        {prepulls.map((item) => {
          const name = joinNames(item.faces, lang);
          const selected = selection?.kind === "prepull" && selection.id === item.entry.id;
          const armed = altTarget?.kind === "prepull" && altTarget.id === item.entry.id;
          const slot: SlotRef = { kind: "prepull", id: item.entry.id };
          const left = layout.x(item.time + item.lock / 2);
          return (
            <div key={item.entry.id}>
              <button type="button" className="prepull-time" style={{ left }} aria-label={`${name} 开怪前开始时间`}
                onClick={() => onSelect(slot)}>{fmtTime(item.time)}</button>
              <button
                type="button"
                draggable
                onDragStart={(event) => { drag.current = slot; sourceAction.current = item.action; setInternalKind("ability"); event.dataTransfer.effectAllowed = "move"; }}
                onDragEnd={clearDrag}
                className={`ogcd-hit${selected ? " is-sel" : ""}${armed ? " is-alt" : ""}`}
                style={{ left }}
                data-slot-id={item.entry.id}
                title={name}
                onClick={() => onSelect(slot)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  onSelect(slot);
                  onContext({ x: event.clientX, y: event.clientY }, slot);
                }}
              >
                <span className="ogcd-name">{name}</span>
                <SkillFace actions={item.faces} size={72} alt={name} />
              </button>
            </div>
          );
        })}

        {plans.map((plan, planIndex) => {
          const cells = abilityCells(plan, plans[planIndex + 1], layout.x);
          const weaveXs = plan.weaves.map(w => w.clips ? layout.x(w.time) :
            weaveAxis(plan, cells, w.lock).toX(round2(w.time - plan.time)));
          const iconSize = Math.min(72, Math.max(16, cells.slotWidth - 12));
          const selected = selection?.kind === "gcd" && selection.id === plan.entry.id;
          const armed = altTarget?.kind === "gcd" && altTarget.id === plan.entry.id;
          const name = joinNames(plan.faces, lang);
          const rings = buffs.filter((buff) => plan.time + 0.05 >= buff.start - 0.03 && plan.time < buff.end - 0.03);
          const ghosts = selected || draggingAbility ? ghostSlots(plan, cells) : [];
          const slot: SlotRef = { kind: "gcd", id: plan.entry.id };
          return (
            <div key={plan.entry.id}>
              {plan.entry.prepull && (
                <button type="button" className="prepull-time" style={{ left: layout.x(plan.time) }} aria-label={`${name} 开怪前开始时间`}
                  onClick={() => onSelect(slot)}>{fmtTime(plan.time)}</button>
              )}
              <button
                type="button"
                draggable
                className={`gcd-hit${selected ? " is-sel" : ""}${armed ? " is-alt" : ""}`}
                style={{ left: layout.x(plan.time) }}
                data-gcd={plan.entry.id}
                data-slot-id={plan.entry.id}
                title={name + " · " + fmtTime(plan.time) + "s" + (plan.canDelayPull ? (lang === "cn" ? " · 拖动微调起手" : " · Drag to adjust opener") : "")}
                onClick={() => onSelect(slot)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  onSelect(slot);
                  onContext({ x: event.clientX, y: event.clientY }, slot);
                }}
                onDragStart={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  gcdGrabOffset.current = (event.clientX - rect.left - rect.width / 2) * event.currentTarget.offsetWidth / rect.width;
                  drag.current = slot; sourceAction.current = plan.action; setInternalKind("gcd"); event.dataTransfer.effectAllowed = "move";
                }}
                onDragEnd={clearDrag}

              >
                <SkillFace actions={plan.faces} size={Math.min(ICON,
                  planIndex > 0 ? Math.max(30, layout.x(plan.time) - layout.x(plans[planIndex - 1].time) - 6) : ICON,
                  plans[planIndex + 1] ? Math.max(30, layout.x(plans[planIndex + 1].time) - layout.x(plan.time) - 6) : ICON
                )} rings={rings.map((buff) => buff.color)} alt={name} />
                <span className="gcd-name">{name}</span>
                {plan.index > 0 && <span className="gcd-index">{plan.index}</span>}
              </button>
              {selected && plan.clip > 0.02 && (
                <span className="clip-tag" style={{ left: layout.x(plan.windowEnd) }}>
                  +{fmtTime(plan.clip)}s
                </span>
              )}
              {ghosts.map((center, index) => (
                <span
                  key={index}
                  className={"ghost" + (draggingAbility ? " is-target" : "")}
                  style={{ left: center, width: Math.min(28, Math.max(8, cells.slotWidth - 8)), height: Math.min(28, Math.max(8, cells.slotWidth - 8)) }}
                  title="还能插入能力技"

                />
              ))}
              {[...plan.weaves, ...plan.pets].map((weave, index) => {
                const weaveName = joinNames(weave.faces, lang);
                const weaveSel = selection?.kind === "weave" && selection.id === weave.id;
                const weaveArmed = altTarget?.kind === "weave" && altTarget.id === weave.id;
                const weaveSlot: SlotRef = { kind: "weave", id: weave.id, parentId: plan.entry.id };
                const pet = !!weave.action.pet;
                const displayX = pet ? layout.x(weave.time) : weaveXs[index];
                const availableWidth = plan.weaves.length === 1 ? cells.right - cells.left : cells.slotWidth;
                const labelWidth = pet ? 90 : Math.min(170, Math.max(80, availableWidth - 8));
                const raised = !pet && index === 1 && displayX - weaveXs[0] < Math.max(iconSize, labelWidth) + 4;
                return (
                  <button
                    type="button"
                    draggable
                    key={weave.id}
                    data-weave-id={weave.id}
                    data-slot-id={weave.id}
                    className={`ogcd-hit${pet ? " pet-hit" : ""}${raised ? " is-raised" : ""}${weaveSel ? " is-sel" : ""}${weaveArmed ? " is-alt" : ""}${weave.clips ? " is-clip" : ""}`}
                    title={weaveName + " · " + fmtTime(weave.time) + "s"}
                    style={{ left: displayX, width: labelWidth, minWidth: 0 }}
                    onClick={() => onSelect(weaveSlot)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      onSelect(weaveSlot);
                      onContext({ x: event.clientX, y: event.clientY }, weaveSlot);
                    }}
                    onDragStart={(event) => { drag.current = weaveSlot; sourceAction.current = weave.action; setInternalKind("ability"); event.dataTransfer.effectAllowed = "move"; }}
                    onDragEnd={clearDrag}

                  >
                    <span className="ogcd-name">{weaveName}</span>
                    <span className="ogcd-icon-slot"><SkillFace actions={weave.faces} size={pet ? 40 : iconSize} alt={weaveName} /></span>
                  </button>
                );
              })}
            </div>
          );
        })}

        {layout.rows.map((row, rowIndex) =>
          row.map((buff) => {
            const continues = buff.end > layout.actionEnd;
            const left = layout.x(buff.start);
            const right = continues ? layout.x(layout.actionEnd) + BUFF_ARROW_TAIL : layout.x(buff.end);
            const remaining = fmtTime(buff.end - layout.actionEnd);
            const title = continues
              ? (lang === "cn" ? `${buff.label} · 轴末剩余 ${remaining} 秒` : `${buff.label} · ${remaining}s remaining at timeline end`)
              : buff.label;
            return (
              <div
                key={buff.sourceId}
                className={continues ? "buff-line continues" : "buff-line"}
                title={title}
                style={{ left, width: right - left, top: BUFF_TOP + rowIndex * 68, color: buff.color }}
              >
                <span className="buff-caption" style={{
                  transform: `translateX(clamp(${PAD - left}px, calc(${layout.width - PAD - left}px - 100%), 38px))`,
                }}>
                  <img src={`/${buff.icon}`} alt="" />
                  <span>{buff.label}{buff.party ? (lang === "cn" ? " · 团辅" : " · party") : ""}</span>
                </span>
                {continues && (
                  <svg className="buff-arrow" width="14" height="16" viewBox="0 0 14 16" aria-hidden="true">
                    <path d="M2 2L12 8L2 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </div>
            );
          }),
        )}

        {plans.length === 0 && prepulls.length === 0 && <div className="empty-hint">从左侧点一个战技、魔法或开怪前能力技，开始排这条时间轴</div>}
      </div>
    </div>
  );
}

function canvasHeight(buffRows: number) {
  return BUFF_TOP + Math.max(1, buffRows) * 68 + 22;
}

function intervalBar(plan: GcdPlan, next: GcdPlan | undefined, x: (time: number) => number) {
  // The bar runs behind GCD icons; ability cells are inset between their visible edges.
  const left = x(plan.time);
  const right = next ? x(next.time) : x(plan.windowEnd);
  const width = right - left;
  if (width < 8) return null;

  let castWidth = 0;
  if (plan.cast > 0.05) {
    const castRight = Math.min(right, x(plan.time + plan.cast));
    castWidth = Math.max(0, castRight - left);
  }
  return {
    key: plan.entry.id,
    left,
    width,
    castWidth,
    castNote: plan.cast > 0.05 ? `咏唱 ${plan.cast}s，整段 GCD ${plan.span}s` : `整段 GCD ${plan.span}s`,
  };
}

function abilityCells(plan: GcdPlan, next: GcdPlan | undefined, x: (time: number) => number) {
  const left = Math.max(x(plan.windowStart), x(plan.time) + ICON / 2 + 8);
  const naturalEnd = x(plan.weaveEnd);
  const right = Math.max(left, Math.min(naturalEnd, next ? x(next.time) - ICON / 2 - 8 : naturalEnd));
  return { left, right, slotWidth: plan.slots > 0 ? (right - left) / plan.slots : 0 };
}

// The graph reserves space for GCD icons. These shared anchors keep default
// presses centred, and make screen positions and edited seconds exact inverses.
function weaveAxis(plan: GcdPlan, cells: ReturnType<typeof abilityCells>, lock: number) {
  const min = round2(plan.windowStart - plan.time);
  const max = Math.max(min, round2(plan.weaveEnd - plan.time - WEAVE_MARGIN));
  const inset = Math.min(36, cells.slotWidth * 0.30);
  const points = [{ time: min, x: cells.left + inset }];
  for (let slot = 0; slot < plan.slots; slot++) {
    const time = Math.max(min, Math.min(max, round2(weaveSlotCenter(plan.windowStart, plan.weaveEnd, plan.slots, slot) - lock / 2 - plan.time)));
    const x = cells.left + cells.slotWidth * (slot + 0.5);
    if (time === points.at(-1)!.time) points.at(-1)!.x = x;
    else points.push({ time, x });
  }
  if (max > points.at(-1)!.time) points.push({ time: max, x: cells.right - inset });
  function interpolate(value: number, from: "x" | "time", to: "x" | "time") {
    if (value <= points[0][from]) return points[0][to];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (value <= b[from]) return a[to] + (value - a[from]) / (b[from] - a[from]) * (b[to] - a[to]);
    }
    return points.at(-1)![to];
  }
  return { toOffset: (x: number) => interpolate(x, "x", "time"), toX: (t: number) => interpolate(t, "time", "x") };
}
function packBuffs(buffs: BuffPlan[]) {
  const rows: BuffPlan[][] = [];
  const sorted = [...buffs].sort((a, b) => a.start - b.start);
  for (const buff of sorted) {
    const row = rows.find((items) => items.every((item) => item.end <= buff.start + 0.05 || item.start >= buff.end - 0.05));
    if (row) row.push(buff);
    else rows.push([buff]);
  }
  return rows;
}

function ghostSlots(plan: GcdPlan, cells: ReturnType<typeof abilityCells>) {
  const centers: number[] = [];
  for (let slot = 0; slot < plan.slots; slot++) {
    const occupied = plan.weaves.some(weave => weave.slot === slot);
    if (!occupied) centers.push(cells.left + cells.slotWidth * (slot + 0.5));
  }
  return centers;
}

function joinNames(actions: Action[], lang: Lang) {
  return actions.map((action) => displayName(action, lang)).join(" / ");
}

function SkillFace({
  actions,
  size,
  alt,
  rings = [],
}: {
  actions: Action[];
  size: number;
  alt: string;
  rings?: string[];
}) {
  if (actions.length <= 1) {
    return <Icon action={actions[0]} size={size} alt={alt} rings={rings} />;
  }
  const shadow = rings.map((color, index) => `0 0 0 ${2 + index * 3}px ${color}`).join(", ");
  return (
    <span className="alt-face" style={{ width: size, height: size, boxShadow: shadow || undefined }}>
      {actions.map((action, index) => (
        <img
          key={`${action.id}-${index}`}
          className="skill-icon"
          src={`/${action.icon}`}
          width={size}
          height={size}
          alt=""
          draggable={false}
          style={{ clipPath: bandClip(index, actions.length) }}
        />
      ))}
      <svg className="alt-slash" viewBox="0 0 100 100" aria-hidden="true">
        {slashLines(actions.length).map((line, index) => (
          <g key={index}>
            <line {...line} stroke="#101218" strokeWidth={18} />
            <line {...line} stroke="#f7f9fc" strokeWidth={7} />
          </g>
        ))}
      </svg>
    </span>
  );
}

function bandClip(index: number, count: number) {
  if (count <= 2) {
    return index === 0 ? "polygon(0 0, 100% 0, 0 100%)" : "polygon(100% 0, 100% 100%, 0 100%)";
  }
  if (index === 0) return "polygon(0 0, 70% 0, 0 70%)";
  if (index === 1) return "polygon(70% 0, 100% 0, 100% 30%, 30% 100%, 0 100%, 0 70%)";
  return "polygon(100% 30%, 100% 100%, 30% 100%)";
}

function slashLines(count: number) {
  if (count <= 2) return [{ x1: 108, y1: -8, x2: -8, y2: 108 }];
  return [
    { x1: 82, y1: -12, x2: -12, y2: 82 },
    { x1: 112, y1: 18, x2: 18, y2: 112 },
  ];
}

function Icon({
  action,
  size,
  alt,
  rings = [],
}: {
  action: Action;
  size: number;
  alt: string;
  rings?: string[];
}) {
  const shadow = rings.map((color, index) => `0 0 0 ${2 + index * 3}px ${color}`).join(", ");
  return (
    <img
      className="skill-icon"
      src={`/${action.icon}`}
      width={size}
      height={size}
      alt={alt}
      draggable={false}
      style={{ boxShadow: shadow || undefined }}
    />
  );
}

