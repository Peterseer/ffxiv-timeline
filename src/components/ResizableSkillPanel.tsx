import { useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent, ReactNode } from "react";

const MIN_WIDTH = 200;
const MAX_WIDTH = 520;
const WIDTH_KEY = "ffxiv-timeline-skill-panel-width";

function limitWidth(width: number) {
  return Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, width)));
}

function savedWidth() {
  try {
    const value = Number(localStorage.getItem(WIDTH_KEY));
    return Number.isFinite(value) && value > 0 ? limitWidth(value) : null;
  } catch { return null; }
}

export function ResizableSkillPanel({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState(savedWidth);
  const panel = useRef<HTMLDivElement>(null);
  const separator = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const node = panel.current;
    if (!node) return;
    const measure = () => separator.current?.setAttribute("aria-valuenow", String(node.offsetWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  function remember(value: number | null) {
    setWidth(value);
    try {
      if (value === null) localStorage.removeItem(WIDTH_KEY);
      else localStorage.setItem(WIDTH_KEY, String(value));
    } catch { /* The current window can still be resized. */ }
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    drag.current = null;
    const handle = event.currentTarget;
    delete handle.dataset.resizing;
    if (handle.hasPointerCapture(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    const value = event.type === "pointerup" ? start.width + event.clientX - start.x : panel.current!.offsetWidth;
    remember(limitWidth(value));
  }

  return <div ref={panel} className="skill-panel" style={width === null ? undefined : { width }}>
    {children}
    <div ref={separator} className="skill-panel-divider" role="separator" tabIndex={0} aria-label="技能列表宽度"
      aria-controls="skill-palette" aria-orientation="vertical" aria-valuemin={MIN_WIDTH} aria-valuemax={MAX_WIDTH}
      title="拖动调整技能栏宽度，双击恢复默认"
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        drag.current = { id: event.pointerId, x: event.clientX, width: panel.current!.offsetWidth };
        event.currentTarget.dataset.resizing = "true";
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const start = drag.current;
        if (start?.id === event.pointerId) setWidth(limitWidth(start.width + event.clientX - start.x));
      }}
      onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} onDoubleClick={() => remember(null)}
      onKeyDown={event => {
        const current = panel.current!.offsetWidth;
        const sizes: Record<string, number> = { ArrowLeft: current - 10, ArrowRight: current + 10, Home: MIN_WIDTH, End: MAX_WIDTH };
        if (!Object.hasOwn(sizes, event.key)) return;
        event.preventDefault();
        remember(limitWidth(sizes[event.key]));
      }}
    />
  </div>;
}
