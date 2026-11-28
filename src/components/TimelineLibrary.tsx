import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { jobById, jobIcon } from "../lib/actions";
import type { Project } from "../types";

type GroupBy = "job" | "updatedAt" | "createdAt" | "favorite";
type Icon = "library" | "collapse" | "star" | "clock" | "calendar" | "plus";
const paths: Record<Icon, string> = {
  library: "M3 4h4v16H3z M10 4h3v16h-3z M15 5l3-1 4 15-3 1z",
  collapse: "m14 6-6 6 6 6",
  star: "m12 3 2.8 5.7 6.3.9-4.6 4.4 1.1 6.3-5.6-3-5.6 3 1.1-6.3L3 9.6l6.2-.9z",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 7v5l3 2",
  calendar: "M4 5h16v15H4z M4 10h16 M8 3v4 M16 3v4",
  plus: "M12 5v14 M5 12h14",
};

function SymbolIcon({ name, filled = false }: { name: Icon; filled?: boolean }) {
  return <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" fill={filled ? "currentColor" : "none"}
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

const day = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });
const dateTime = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const preferenceKey = "ffxiv-timeline-library-view";

function initialView(): { groupBy: GroupBy; collapsed: boolean } {
  try {
    const value = JSON.parse(localStorage.getItem(preferenceKey) ?? "{}");
    return { groupBy: ["job", "createdAt", "updatedAt", "favorite"].includes(value.groupBy) ? value.groupBy : "job", collapsed: value.collapsed === true };
  } catch { return { groupBy: "job", collapsed: false }; }
}

type Props = {
  library: Project[];
  onOpen: (id: string) => void;
  onFavorite: (id: string) => void;
  onNew: () => void;
  saveFailed: boolean;
  migrationFailed: boolean;
  children: ReactNode;
};

export function TimelineLibrary({ library, onOpen, onFavorite, onNew, saveFailed, migrationFailed, children }: Props) {
  const [view, setView] = useState(initialView);
  const { groupBy, collapsed } = view;
  useEffect(() => {
    try { localStorage.setItem(preferenceKey, JSON.stringify(view)); } catch { /* The view still works for this session. */ }
  }, [view]);
  const groups = useMemo(() => {
    const field = groupBy === "createdAt" ? "createdAt" : "updatedAt";
    const sorted = library.filter(p => groupBy !== "favorite" || p.favorite).sort((a, b) =>
      (b[field] ?? -Infinity) - (a[field] ?? -Infinity) || a.title.localeCompare(b.title, "zh-CN") || a.id.localeCompare(b.id));
    const byJob = groupBy === "job" || groupBy === "favorite";
    const result = new Map<string, Project[]>();
    for (const p of sorted) {
      const key = byJob ? p.jobId : p[field] == null ? "时间未记录" : day.format(p[field]);
      const items = result.get(key);
      if (items) items.push(p);
      else result.set(key, [p]);
    }
    const entries = [...result];
    if (byJob) entries.sort(([a], [b]) => jobById(a).cn.localeCompare(jobById(b).cn, "zh-CN"));
    return entries;
  }, [library, groupBy]);
  const toggle = () => setView(old => ({ ...old, collapsed: !old.collapsed }));
  const toggleLabel = collapsed ? "展开时间轴库" : "收起时间轴库";
  return (
    <aside className={"library-sidebar" + (collapsed ? " is-collapsed" : "")} aria-label="时间轴库">
      <div className="library-head">
        {!collapsed && <h2><SymbolIcon name="library" />时间轴库</h2>}
        <button type="button" className="library-icon-button" onClick={toggle} aria-expanded={!collapsed} aria-controls="library-content" aria-label={toggleLabel} title={toggleLabel}>
          <SymbolIcon name={collapsed ? "library" : "collapse"} />
        </button>
      </div>
      <div className="library-content" id="library-content" hidden={collapsed}>
        <button type="button" className="library-new" onClick={onNew}><SymbolIcon name="plus" />新建时间轴</button>
        <label className="library-filter">分类
          <select value={groupBy} onChange={e => setView({ collapsed, groupBy: e.target.value as GroupBy })}>
            <option value="job">按职业</option><option value="updatedAt">按修改时间</option>
            <option value="createdAt">按创建时间</option><option value="favorite">我的收藏</option>
          </select>
        </label>
        <div className="library-list">
          {groups.map(([key, items]) => {
            const byJob = groupBy === "job" || groupBy === "favorite";
            return <section key={key} className="library-group">
              <h3>{byJob ? <img src={jobIcon(key)} alt="" /> : <SymbolIcon name={groupBy === "createdAt" ? "calendar" : "clock"} />}
                {byJob ? jobById(key).cn : key}<small>{items.length}</small></h3>
              {items.map(p => {
                const selected = p.id === library[0].id;
                const stamp = groupBy === "createdAt" ? p.createdAt : p.updatedAt;
                const starLabel = (p.favorite ? "取消收藏" : "收藏") + "「" + (p.title || "未命名") + "」";
                return <div key={p.id} className={"library-row" + (selected ? " is-current" : "")}>
                  <button type="button" className="library-open" aria-current={selected ? "true" : undefined}
                    onClick={() => { if (!selected) onOpen(p.id); }} title={(p.title || "未命名") + " · " + jobById(p.jobId).cn}>
                    <img src={jobIcon(p.jobId)} alt={jobById(p.jobId).cn} />
                    <span><strong>{p.title || "未命名"}</strong><small>{stamp == null ? "时间未记录" : dateTime.format(stamp)}</small></span>
                  </button>
                  <button type="button" className="library-star" aria-label={starLabel} title={starLabel} aria-pressed={p.favorite} onClick={() => onFavorite(p.id)}>
                    <SymbolIcon name="star" filled={p.favorite} />
                  </button>
                </div>;
              })}
            </section>;
          })}
          {!groups.length && <p className="library-empty">点时间轴旁的星标即可收藏。</p>}
        </div>
        <div className="library-footer">
          <details><summary>时间轴文件</summary><div className="library-files">{children}</div></details>
          <span className={saveFailed ? "warn" : "muted"} role="status">{saveFailed ? "自动保存失败，请导出时间轴库备份" : "已自动保存"}</span>
          {migrationFailed && <span className="warn">旧版时间轴读取失败，下次启动会重试。</span>}
        </div>
      </div>
    </aside>
  );
}
