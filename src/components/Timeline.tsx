import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, RefObject } from "react";
import { jobById, displayName, petName } from "../lib/actions";
import { dragKind, readActionDrag } from "../lib/drag";
import { fmtTime, isGcd, round2, visualTimeScale, weaveDrop, weaveSlotCenter, WEAVE_MARGIN } from "../lib/timing";
import type { BuffPlan, GcdPlan, PrepullPlan } from "../lib/timing";
import { spaceIconRows } from "../lib/timeline-axis";
import type { AxisMarker, TimelineView } from "../lib/timeline-axis";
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
  viewRef?: RefObject<TimelineView | null>;
  zoom?: number;
  forExport?: boolean;
  onSelect: (selection: Selection) => void;
  onContext: (point: { x: number; y: number }, target: SlotRef) => void;
  onReorder: (from: SlotRef, to: InsertTarget) => void;
  dragAction: Action | null;
  onInsert: (actionId: string, target: InsertTarget | null) => void;
};

const PAD = 48;
const ICON = 90;
const ABILITY_ICON = 48;
const PET_ICON = 40;
const ICON_GAP = 6;
const ABILITY_BOTTOM = 297;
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
  viewRef,
  zoom = 1,
  forExport = false,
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
    if (forExport) return;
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
  }, [forExport]);

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card || forExport) return;
    const next = new Map<string, number>();
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    card.querySelectorAll<HTMLElement>("[data-slot-id]").forEach((node) => {
      const id = node.dataset.slotId;
      const left = Number(node.dataset.chartX);
      if (!id || !Number.isFinite(left)) return;
      next.set(id, left);
      if (reduceMotion) return;
      const previous = lastPositions.current.get(id);
      if (previous != null && Math.abs(previous - left) > 1) {
        node.animate([
          { transform: "translateX(calc(-50% + " + (axis.project(previous) - axis.project(left)) + "px))" },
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
  }, [plans, prepulls, cardRef, forExport]);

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

  const windows = useMemo(() => plans.map((plan, index) => {
    const cells = abilityCells(plan, plans[index + 1], layout.x);
    const centers = plan.weaves.map(w => w.slot >= plan.slots || w.time > round2(plan.weaveEnd - WEAVE_MARGIN)
      ? layout.x(w.time) : weaveAxis(plan, cells, w.lock).toX(round2(w.time - plan.time)));
    return { cells, centers };
  }), [plans, layout]);

  const markers = useMemo(() => {
    const edges = [{ x: 0, halfWidth: 0 }, { x: layout.width, halfWidth: 0 }];
    const abilities: AxisMarker[] = [...edges], pets: AxisMarker[] = [...edges];
    const radius = (ABILITY_ICON + ICON_GAP) / 2;
    for (const item of prepulls) {
      const pet = item.action.pet;
      (pet ? pets : abilities).push({ x: layout.x(item.time + item.lock / 2), halfWidth: pet ? (PET_ICON + ICON_GAP) / 2 : radius });
    }
    plans.forEach((plan, index) => {
      const { cells, centers } = windows[index];
      if (centers.length && cells.slotWidth > 0) {
        for (let i = 0; i <= plan.slots; i++) abilities.push({ x: cells.left + i * cells.slotWidth, halfWidth: 0 });
      }
      for (const x of centers) abilities.push({ x, halfWidth: radius });
      for (const item of plan.pets) pets.push({ x: layout.x(item.time), halfWidth: (PET_ICON + ICON_GAP) / 2 });
    });
    return [abilities, pets];
  }, [layout, plans, prepulls, windows]);
  const axis = useMemo(() => spaceIconRows(markers, zoom), [markers, zoom]);
  const labelWidths = useMemo(() => markers.map(row => {
    const xs = [...new Set(row.filter(m => m.halfWidth > 0).map(m => m.x))].sort((a, b) => a - b);
    return new Map(xs.map((x, i) => {
      const left = i > 0 ? axis.project(x) - axis.project(xs[i - 1]) : Infinity;
      const right = i + 1 < xs.length ? axis.project(xs[i + 1]) - axis.project(x) : Infinity;
      return [x, Math.max(1, Math.min(170, left - 4, right - 4))];
    }));
  }), [markers, axis]);
  const hasAbilities = markers[0].some(marker => marker.halfWidth > 0);
  const hasPets = markers[1].some(marker => marker.halfWidth > 0);
  const { insetY, petBottom } = abilityRows(zoom, hasAbilities, hasPets);
  const trackHeight = canvasHeight(layout.rows.length);
  const abilityY = ABILITY_BOTTOM - ABILITY_ICON / (2 * zoom);
  const petY = petBottom - PET_ICON / (2 * zoom);

  useLayoutEffect(() => {
    if (!viewRef) return;
    viewRef.current = { axis, fit(width, height) {
      const card = cardRef.current;
      const header = card?.querySelector<HTMLElement>(".card-head");
      // A short timeline can be narrower than its title and patch text.
      const headerWidth = card && card.offsetWidth > Math.ceil(axis.project(layout.width)) ? card.offsetWidth : 0;
      let lo = 10, hi = 200;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2), ratio = mid / 100;
        const w = Math.max(headerWidth, spaceIconRows(markers, ratio).project(layout.width));
        const h = (header?.offsetHeight ?? 220) + trackHeight + abilityRows(ratio, hasAbilities, hasPets).insetY;
        if (w * ratio <= width && h * ratio <= height) lo = mid;
        else hi = mid - 1;
      }
      return lo / 100;
    } };
    return () => { viewRef.current = null; };
  }, [axis, markers, layout.width, trackHeight, viewRef, cardRef, hasAbilities, hasPets]);

  const draggingAbility = (!!dragAction && !isGcd(dragAction)) || internalKind === "ability";

  function activeKind(event: ReactDragEvent): "gcd" | "ability" | null {
    return dragKind(event.dataTransfer, dragAction) || internalKind;
  }

  function locate(event: ReactDragEvent, kind: "gcd" | "ability") {
    const canvas = event.currentTarget as HTMLElement;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width / canvas.offsetWidth || 1;
    const scaleY = rect.height / canvas.offsetHeight || 1;
    const x = axis.unproject((event.clientX - rect.left) / scaleX);
    const y = (event.clientY - rect.top) / scaleY - insetY;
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
    const top = Math.min(115, ABILITY_BOTTOM - ABILITY_ICON / zoom, hasPets ? petBottom - PET_ICON / zoom : 115);
    if (y < top || y > 330) return { target: null, x, y: abilityY, label: "请拖到能力技空位" };
    const source = sourceAction.current ?? dragAction;
    const parent = plans.find(plan => {
      const left = layout.x(plan.time);
      const right = layout.x(plan.weaveEnd);
      return x >= left && x < right;
    });
    if (x < pullX && !parent) {
      const lead = Math.max(0, Math.min(30, (pullX - x) / pxPerSec));
      return { target: { kind: "prepull-ability", lead } as InsertTarget, x, y: source?.pet ? petY : abilityY,
        label: source?.pet ? "开怪前" + petName(source) + "行动" : "开怪前能力技" };
    }
    if (!parent) return { target: null, x, y: abilityY, label: plans.length ? "超出能力技窗口" : "请先放置 GCD" };
    if (source?.pet) {
      const width = layout.x(parent.weaveEnd) - layout.x(parent.time);
      const offset = round2(Math.max(0, Math.min(parent.weaveEnd - parent.time - WEAVE_MARGIN,
        (x - layout.x(parent.time)) / width * (parent.weaveEnd - parent.time))));
      return { target: { kind: "weave", parentId: parent.entry.id, beforeWeaveId: null, slot: 0, offset } as InsertTarget,
        x: layout.x(parent.time + offset), y: petY, label: petName(source) + " · " + fmtTime(parent.time + offset) + "s" };
    }
    if (!parent.slots) return { target: null, x, y: abilityY, label: "这个间隔没有能力技空位" };
    const cells = abilityCells(parent, plans[plans.indexOf(parent) + 1], layout.x);
    const lock = source?.animationLock || project.weaveLock;
    const weaveScale = weaveAxis(parent, cells, lock);
    const latest = parent.weaveEnd - WEAVE_MARGIN;
    if (cells.slotWidth < 1 || x < layout.x(parent.windowStart) ||
        x > Math.max(layout.x(latest), weaveScale.toX(latest - parent.time)) + 0.5)
      return { target: null, x, y: abilityY, label: "超出能力技窗口" };
    const place = weaveDrop(parent, weaveScale.toOffset(x), lock, drag.current?.id);
    if (!place) return { target: null, x, y: abilityY, label: "这个间隔没有足够的空位" };
    const marker = weaveScale.toX(place.offset);
    const slot = Math.max(0, Math.min(parent.slots - 1, Math.floor((marker - cells.left) / cells.slotWidth)));
    const target: InsertTarget = { kind: "weave", parentId: parent.entry.id, slot, ...place };
    return { target, x: marker, y: abilityY, label: "插入 · " + fmtTime(parent.time + place.offset) + "s" };

  }

  function clearDrag() {
    drag.current = null;
    sourceAction.current = null;
    setInternalKind(null);
    setPreview(null);
  }

  return (
    <div
      className={"timeline-card" + (forExport ? " exporting" : "")}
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
        style={{ width: axis.project(layout.width), height: trackHeight + insetY }}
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
        <div className="timeline-tracks" style={{ top: insetY, height: trackHeight }}>
        {preview && <div className={"drop-preview" + (preview.target ? " is-valid" : " is-invalid")} style={{ transform: "translate3d(" + axis.project(preview.x) + "px," + preview.y + "px,0)" }}><span className="drop-preview-line" /><span className="drop-preview-label">{preview.target ? "✓ " : "× "}{preview.label}</span></div>}
        <div className="pull" style={{ left: axis.project(layout.pullX), top: 135 - insetY, height: 265 + insetY }}>
          <span>{lang === "cn" ? "开怪" : "Pull"}</span>
        </div>

        {plans.map((plan, planIndex) => {
          const next = plans[planIndex + 1];
          const bar = intervalBar(plan, next, layout.x);
          if (!bar) return null;
          const { cells } = windows[planIndex];
          const left = axis.project(bar.left), width = axis.project(bar.left + bar.width) - left;
          return (
            <span key={bar.key} className="gcd-bar" style={{ left, width }} title={bar.castNote}>
              {bar.castWidth > 1 && <span className="cast-fill" style={{ width: axis.project(bar.left + bar.castWidth) - left }} />}
              {Array.from({ length: Math.max(0, plan.slots - 1) }, (_, index) =>
                axis.project(cells.left + cells.slotWidth * (index + 1)) - left)
                .filter((position) => position > 3 && position < width - 3)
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
          const pet = !!item.action.pet;
          return (
            <div key={item.entry.id}>
              <button type="button" className="prepull-time" style={{ left: axis.project(left), top: 65 - insetY }} aria-label={`${name} 开怪前开始时间`}
                onClick={() => onSelect(slot)}>{fmtTime(item.time)}</button>
              <button
                type="button"
                draggable
                onDragStart={(event) => { drag.current = slot; sourceAction.current = item.action; setInternalKind("ability"); event.dataTransfer.effectAllowed = "move"; }}
                onDragEnd={clearDrag}
                className={`ogcd-hit${pet ? " pet-hit" : ""}${selected ? " is-sel" : ""}${armed ? " is-alt" : ""}`}
                style={{ left: axis.project(left), width: labelWidths[pet ? 1 : 0].get(left), bottom: pet ? `calc(100% - ${petBottom}px)` : undefined }}
                data-chart-x={left}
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
                <SkillFace actions={item.faces} size={(pet ? PET_ICON : ABILITY_ICON) / zoom} alt={name} />
              </button>
            </div>
          );
        })}

        {plans.map((plan, planIndex) => {
          const { cells, centers } = windows[planIndex];
          const gcdX = layout.x(plan.time);
          const selected = selection?.kind === "gcd" && selection.id === plan.entry.id;
          const armed = altTarget?.kind === "gcd" && altTarget.id === plan.entry.id;
          const name = joinNames(plan.faces, lang);
          const rings = buffs.filter((buff) => plan.time + 0.05 >= buff.start - 0.03 && plan.time < buff.end - 0.03);
          const ghosts = selected || draggingAbility ? ghostSlots(plan, cells) : [];
          const slot: SlotRef = { kind: "gcd", id: plan.entry.id };
          return (
            <div key={plan.entry.id}>
              {plan.entry.prepull && (
                <button type="button" className="prepull-time" style={{ left: axis.project(gcdX), top: 65 - insetY }} aria-label={`${name} 开怪前开始时间`}
                  onClick={() => onSelect(slot)}>{fmtTime(plan.time)}</button>
              )}
              <button
                type="button"
                draggable
                className={`gcd-hit${selected ? " is-sel" : ""}${armed ? " is-alt" : ""}`}
                style={{ left: axis.project(gcdX) }}
                data-chart-x={gcdX}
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
                  const dx = (event.clientX - rect.left - rect.width / 2) * event.currentTarget.offsetWidth / rect.width;
                  gcdGrabOffset.current = axis.unproject(axis.project(gcdX) + dx) - gcdX;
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
                <span className="clip-tag" style={{ left: axis.project(layout.x(plan.windowEnd)) }}>
                  +{fmtTime(plan.clip)}s
                </span>
              )}
              {ghosts.map((center, index) => (
                <span
                  key={index}
                  className={"ghost" + (draggingAbility ? " is-target" : "")}
                  style={{ left: axis.project(center), top: abilityY, width: Math.min(28, Math.max(8, cells.slotWidth - 8)), height: Math.min(28, Math.max(8, cells.slotWidth - 8)) }}
                  title="还能插入能力技"

                />
              ))}
              {[...plan.weaves, ...plan.pets].map((weave, index) => {
                const weaveName = joinNames(weave.faces, lang);
                const weaveSel = selection?.kind === "weave" && selection.id === weave.id;
                const weaveArmed = altTarget?.kind === "weave" && altTarget.id === weave.id;
                const weaveSlot: SlotRef = { kind: "weave", id: weave.id, parentId: plan.entry.id };
                const pet = !!weave.action.pet;
                const chartX = pet ? layout.x(weave.time) : centers[index];
                const labelWidth = labelWidths[pet ? 1 : 0].get(chartX);
                return (
                  <button
                    type="button"
                    draggable
                    key={weave.id}
                    data-weave-id={weave.id}
                    data-slot-id={weave.id}
                    data-chart-x={chartX}
                    className={`ogcd-hit${pet ? " pet-hit" : ""}${weaveSel ? " is-sel" : ""}${weaveArmed ? " is-alt" : ""}${weave.clips ? " is-clip" : ""}`}
                    title={weaveName + " · " + fmtTime(weave.time) + "s"}
                    style={{ left: axis.project(chartX), width: labelWidth, bottom: pet ? `calc(100% - ${petBottom}px)` : undefined }}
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
                    <span className="ogcd-icon-slot"><SkillFace actions={weave.faces} size={(pet ? PET_ICON : ABILITY_ICON) / zoom} alt={weaveName} /></span>
                  </button>
                );
              })}
            </div>
          );
        })}

        {layout.rows.map((row, rowIndex) =>
          row.map((buff) => {
            const continues = buff.end > layout.actionEnd;
            const left = axis.project(layout.x(buff.start));
            const right = axis.project(layout.x(continues ? layout.actionEnd : buff.end)) + (continues ? BUFF_ARROW_TAIL : 0);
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
                  transform: `translateX(clamp(${PAD - left}px, calc(${axis.project(layout.width) - PAD - left}px - 100%), 38px))`,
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
    </div>
  );
}

function canvasHeight(buffRows: number) {
  return BUFF_TOP + Math.max(1, buffRows) * 68 + 22;
}

function abilityRows(zoom: number, hasAbilities: boolean, hasPets: boolean) {
  const top = hasAbilities ? ABILITY_BOTTOM - ABILITY_ICON / zoom : Infinity;
  const petBottom = Math.min(210, top - 64);
  const highest = Math.min(top, hasPets ? petBottom - PET_ICON / zoom : Infinity);
  return { petBottom, insetY: Math.max(0, 150 - highest) };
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
  const naturalEnd = x(plan.weaveEnd);
  const start = x(plan.time);
  const left = Math.max(x(plan.windowStart), start + Math.min(ICON / 2 + 8, (naturalEnd - start) / 3));
  // Preserve a draggable lane even when a cast finishes beside the next GCD icon.
  const inset = Math.min(ICON / 2 + 8, Math.max(0, naturalEnd - left) / 2);
  const right = Math.max(left, Math.min(naturalEnd, next ? x(next.time) - inset : naturalEnd));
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
      style={{ width: size, height: size, boxShadow: shadow || undefined }}
    />
  );
}

