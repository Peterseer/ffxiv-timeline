import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { linearAxis } from "../lib/timeline-axis";
import type { TimelineView } from "../lib/timeline-axis";

export function useTimelineZoom() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<TimelineView | null>(null);
  const [zoom, setZoom] = useState(1);
  const desired = useRef(1);
  const rendered = useRef(1);
  const anchor = useRef<{ x: number; y: number; chartX: number; chartY: number; onTracks: boolean } | null>(null);

  const zoomTo = useCallback((value: number, pointer?: { clientX: number; clientY: number }) => {
    const view = scroller.current, chart = frame.current;
    const next = Math.max(0.1, Math.min(2, value));
    if (!view || !chart || next === desired.current) return;
    const viewport = view.getBoundingClientRect(), bounds = chart.getBoundingClientRect();
    const x = pointer ? pointer.clientX - viewport.left : view.clientWidth / 2;
    const y = pointer ? pointer.clientY - viewport.top : view.clientHeight / 2;
    const trackTop = chart.querySelector(".timeline-tracks")?.getBoundingClientRect().top ?? bounds.top;
    const onTracks = viewport.top + y >= trackTop;
    const axis = layoutRef.current?.axis ?? linearAxis;
    anchor.current = { x, y, onTracks,
      chartX: axis.unproject((viewport.left + x - bounds.left) / rendered.current),
      chartY: (viewport.top + y - (onTracks ? trackTop : bounds.top)) / rendered.current };
    desired.current = next;
    setZoom(next);
  }, []);

  useLayoutEffect(() => {
    rendered.current = zoom;
    const view = scroller.current, chart = frame.current, point = anchor.current;
    if (!view || !chart || !point) return;
    anchor.current = null;
    const viewport = view.getBoundingClientRect(), bounds = chart.getBoundingClientRect();
    const axis = layoutRef.current?.axis ?? linearAxis;
    const top = point.onTracks ? chart.querySelector(".timeline-tracks")?.getBoundingClientRect().top ?? bounds.top : bounds.top;
    view.scrollLeft += bounds.left - viewport.left + axis.project(point.chartX) * zoom - point.x;
    view.scrollTop += top - viewport.top + point.chartY * zoom - point.y;
  }, [zoom]);

  useEffect(() => {
    const viewport = viewportRef.current, view = scroller.current;
    if (!viewport || !view) return;
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY || event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 32 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? view.clientHeight : 1;
      const pixels = Math.max(-160, Math.min(160, event.deltaY * unit));
      zoomTo(Math.round((desired.current - pixels / 1000) * 10000) / 10000, event);
    };
    viewport.addEventListener("wheel", wheel, { passive: false });
    return () => viewport.removeEventListener("wheel", wheel);
  }, [zoomTo]);

  return { zoom, zoomTo, viewportRef, scroller, frame, layoutRef };
}
