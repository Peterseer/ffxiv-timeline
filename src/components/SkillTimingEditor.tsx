import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { round2, weaveRange, WEAVE_MARGIN } from "../lib/timing";
import type { GcdPlan, PrepullPlan, WeavePlan } from "../lib/timing";

type Adjustment = {
  label: string; current: number; min: number; max: number; resetLabel: string;
  beforePull?: boolean;
  end?: { offset: number; label: string };
};

export function timingAdjustment(plan?: GcdPlan, weave?: WeavePlan, prepull?: PrepullPlan, nextGcd?: GcdPlan): Adjustment | null {
  if (prepull) return { label: "开怪前开始（秒）", current: prepull.time, min: -30, max: 0, resetLabel: "自动位置", beforePull: true };
  if (!plan) return null;
  if (weave) {
    const index = plan.weaves.indexOf(weave);
    const range = weave.action.pet ? { min: 0, max: round2(plan.weaveEnd - plan.time - WEAVE_MARGIN) }
      : weaveRange(plan, plan.weaves[index - 1], plan.weaves[index + 1], weave.lock);
    return {
      label: "GCD 后（秒）", current: round2(weave.time - plan.time), ...range,
      end: { offset: round2((plan.clip > 0 ? plan.weaveEnd : nextGcd?.time ?? plan.windowEnd) - plan.time),
        label: !nextGcd ? "窗口结束前（秒）" : plan.clip > 0 ? "原定 GCD 前（秒）" : "下个 GCD 前（秒）" },
      resetLabel: weave.action.pet ? "自动位置" : "恢复居中",
    };
  }
  if (plan.entry.prepull) return { label: "开怪前开始（秒）", current: plan.time, min: -15, max: 0, resetLabel: "按咏唱对齐", beforePull: true };
  if (plan.canDelayPull) return { label: "起手延后（秒）", current: plan.entry.pullDelay ?? 0, min: 0, max: Infinity, resetLabel: "恢复原位" };
  return null;
}

function SecondsField({ label, value, min, max, beforePull, onChange }: {
  label: string; value: number; min: number; max: number; beforePull?: boolean; onChange: (seconds: number) => void;
}) {
  const [text, setText] = useState(value.toFixed(2));
  useEffect(() => setText(value.toFixed(2)), [value]);
  function commit() {
    const parsed = text.trim() ? Number(text) : NaN;
    const seconds = beforePull ? -Math.abs(parsed) : parsed;
    const next = Number.isFinite(seconds) ? round2(Math.max(min, Math.min(max, seconds))) : value;
    setText(next.toFixed(2));
    if (min <= max && next !== value) onChange(next);
  }
  return <label className="field">{label}
    <input type="number" step="0.01" min={min} max={Number.isFinite(max) ? max : undefined} value={text} disabled={max < min}
      onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />
  </label>;
}

export function SkillTimingEditor({ slotId, skillName, adjustment, scroller, zoom, onChange, onDismiss }: {
  slotId: string; skillName: string; adjustment: Adjustment; scroller: RefObject<HTMLDivElement | null>; zoom: number;
  onChange: (seconds: number | undefined) => void; onDismiss: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const popup = panel.current, view = scroller.current;
    const target = view?.querySelector<HTMLElement>(`[data-slot-id="${CSS.escape(slotId)}"]`);
    if (!popup || !view || !target) return;
    const face = target.querySelector(".alt-face, .skill-icon") ?? target;
    let frame = 0;
    const place = () => {
      const bounds = view.getBoundingClientRect(), icon = face.getBoundingClientRect();
      const visible = icon.right > bounds.left && icon.left < bounds.left + view.clientWidth
        && icon.bottom > bounds.top && icon.top < bounds.top + view.clientHeight;
      popup.dataset.visible = String(visible);
      if (visible) {
        const pin = (icon.left + icon.right) / 2 - bounds.left;
        const left = Math.max(5, Math.min(pin - popup.offsetWidth / 2, view.clientWidth - popup.offsetWidth - 5));
        const above = Math.max(target.getBoundingClientRect().top, bounds.top) - bounds.top - popup.offsetHeight - 9;
        popup.style.left = left + "px";
        popup.style.top = Math.max(5 - bounds.top, above) + "px";
        popup.style.setProperty("--pin-x", Math.max(10, Math.min(popup.offsetWidth - 10, pin - left)) + "px");
      }
      if (target.getAnimations().some(a => a.playState === "running")) schedule();
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    place();
    const observer = new ResizeObserver(schedule);
    for (const node of [view, target, popup]) observer.observe(node);
    view.addEventListener("scroll", schedule, { passive: true });
    return () => { cancelAnimationFrame(frame); observer.disconnect(); view.removeEventListener("scroll", schedule); };
  }, [slotId, adjustment, scroller, zoom]);

  const { label, current, min, max, resetLabel, end, beforePull } = adjustment;
  return <div ref={panel} className="skill-timing-editor" role="group" aria-label={skillName + "时间微调"}
    onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); onDismiss(); } }}>
    <div className="timing-fields">
      <SecondsField label={label} value={current} min={min} max={max} beforePull={beforePull} onChange={onChange} />
      {end && <SecondsField label={end.label} value={round2(end.offset - current)} min={round2(end.offset - max)}
        max={round2(end.offset - min)} onChange={seconds => onChange(round2(end.offset - seconds))} />}
    </div>
    <div className="timing-buttons">
      <button type="button" aria-label="提前 0.01 秒" disabled={current <= min || max < min}
        onClick={() => onChange(round2(Math.max(min, Math.min(max, current - 0.01))))}>−0.01</button>
      <button type="button" aria-label="推迟 0.01 秒" disabled={current >= max || max < min}
        onClick={() => onChange(round2(Math.max(min, Math.min(max, current + 0.01))))}>+0.01</button>
      <button type="button" onClick={() => onChange(undefined)}>{resetLabel}</button>
    </div>
  </div>;
}
