import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { displayName, jobById, jobIcon, jobs, petName } from "../lib/actions";
import { castLength, fmtTime, gcdInterval, isGcd, weaveSlots } from "../lib/timing";
import { castSpeedEffect } from "../lib/buffs";
import { setActionDrag } from "../lib/drag";
import type { Action, Category, Project } from "../types";

type Filter = "all" | Category;

const FILTERS: { id: Filter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "weaponskill", label: "战技" },
  { id: "spell", label: "魔法" },
  { id: "ability", label: "能力" },
  { id: "item", label: "药品" },
];

type Props = {
  project: Project;
  actions: Action[];
  recent: Action[];
  jobsCollapsed: boolean;
  altArmed: boolean;
  onPick: (action: Action) => void;
  onJob: (jobId: string) => void;
  onToggleJobs: () => void;
  onDragAction: (action: Action | null) => void;
};

export function Palette({ project, actions, recent, jobsCollapsed, altArmed, onPick, onJob, onToggleJobs, onDragAction }: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [hover, setHover] = useState<Action | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const job = jobById(project.jobId);

  useEffect(() => {
    setHover(null);
    setQuery("");
    setFilter("all");
  }, [project.jobId]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return actions.filter((action) => {
      if (action.level > project.level) return false;
      if (filter !== "all" && action.category !== filter) return false;
      if (!q) return true;
      const terms = [action.cn, action.en, action.family?.cn, action.family?.en];
      if (action.jobId === "samurai" && action.en.includes("Kaeshi")) terms.push("燕回返", "Tsubame-gaeshi");
      return terms.some(term => term?.toLowerCase().includes(q));
    });
  }, [actions, query, filter, project.level]);

  const grouped = groupJobs();

  return (
    <aside className="palette" id="skill-palette">
      <button type="button" className="jobs-toggle" onClick={onToggleJobs}>
        <img src={jobIcon(job.id)} alt="" width={22} height={22} />
        <span>{project.lang === "cn" ? job.cn : job.en}</span>
        <em>{jobsCollapsed ? "展开职业" : "收起"}</em>
      </button>
      {!jobsCollapsed && (
      <div className="job-groups">
        {grouped.map((group) => (
          <div key={group.role} className="job-group">
            <span>{group.label}</span>
            <div>
              {group.jobs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={item.id === project.jobId ? "job-btn is-on" : "job-btn"}
                  style={{ "--job": item.color } as CSSProperties}
                  onClick={() => onJob(item.id)}
                  title={project.lang === "cn" ? item.cn : item.en}
                >
                  <img src={jobIcon(item.id)} alt="" width={22} height={22} />
                  <span>{project.lang === "cn" ? item.cn : item.en}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      )}

      <label className="search">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={`搜索${job.cn}技能`}
        />
      </label>

      <div className="filters">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={filter === item.id ? "chip is-on" : "chip"}
            onClick={() => setFilter(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="skill-list">
        {visible.map((action) => {
          const name = displayName(action, project.lang);
          return (
            <button
              key={action.id}
              type="button"
              className={"skill-row" + (draggingId === action.id ? " is-dragging" : "")}
              draggable
              onClick={() => onPick(action)}
              onMouseEnter={() => setHover(action)}
              onFocus={() => setHover(action)}
              onDragStart={(event) => {
                setActionDrag(event.dataTransfer, action);
                setDraggingId(action.id);
                onDragAction(action);
              }}
              onDragEnd={() => { setDraggingId(null); onDragAction(null); }}
            >
              <img src={`/${action.icon}`} alt="" width={36} height={36} draggable={false} />
              <span>
                <strong>{name}</strong>
                <em>
                  {categoryText(action)}
                  {action.level > 1 ? ` · Lv${action.level}` : ""}
                  {action.family ? " · " + action.family[project.lang] : !action.hotbar && !action.pet ? " · 派生" : ""}
                  {action.buff ? ` · ${action.buff.duration}s` : ""}
                </em>
              </span>
            </button>
          );
        })}
        {visible.length === 0 && <p className="muted">没有符合的技能</p>}
      </div>

      <div className="recent">
        <span>常用</span>
        {recent.length === 0 ? (
          <p className="muted">用过的技能会留在这里，方便反复往时间轴上加。</p>
        ) : (
          <div>
            {recent.map((action) => {
              const name = displayName(action, project.lang);
              return (
                <button
                  key={action.id}
                  type="button"
                  draggable
                  className={draggingId === action.id ? "is-dragging" : ""}
                  onClick={() => onPick(action)}
                  title={name}
                  onDragStart={(event) => {
                    setActionDrag(event.dataTransfer, action);
                    setDraggingId(action.id);
                    onDragAction(action);
                  }}
                  onDragEnd={() => { setDraggingId(null); onDragAction(null); }}
                >
                  <img src={`/${action.icon}`} alt="" width={32} height={32} draggable={false} />
                  <em>{name}</em>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="preview">
        {altArmed ? (
          <p className="muted">正在添加备选。点一个技能，它会和当前格子里的技能用斜线排在一起。Esc 取消。</p>
        ) : hover ? (
          <Preview action={hover} project={project} />
        ) : (
          <p className="muted">点技能会按「开怪前/后」开关插入。拖拽战技或魔法到 GCD 时间轴，可在技能之间插入；能力技可放进两发 GCD 之间的空位，也可插在已有能力技前。拖拽时蓝色提示表示可放，红色提示表示不可放。</p>
        )}
      </div>
    </aside>
  );
}

function Preview({ action, project }: { action: Action; project: Project }) {
  const name = displayName(action, project.lang);
  const text = project.lang === "cn" ? action.descriptionCn : action.descriptionEn;
  let math = "";
  if (isGcd(action)) {
    const cast = castLength(action, action.category === "spell" ? project.spellGcd : project.weaponGcd, false, project.level);
    const span = gcdInterval(action, project.weaponGcd, project.spellGcd, project.level);
    const free = Math.max(0, span - cast);
    const slots = action.fixedGcd === 0.5 ? 0 : weaveSlots(free, project.weaveLock);
    math =
      cast > 0
        ? `咏唱 ${fmtTime(cast)}s，GCD ${fmtTime(span)}s，咏唱结束后还剩 ${fmtTime(free)}s，最多插入 ${slots} 个能力技。`
        : `即时 GCD，间隔 ${fmtTime(span)}s，最多插入 ${slots} 个能力技。`;
    if (cast > 0 && slots && free < project.weaveLock) {
      math += ` 读条结束时插入，下一个 GCD 会顺延 ${fmtTime(project.weaveLock - free)}s。`;
    }
  } else if (action.pet) {
    math = `在时间轴上单独标记${petName(action)}的行动时刻。`;
  } else if (action.category === "item") {
    math = `爆发药硬直 ${fmtTime(project.weaveLock)}s，强化药持续 30s。`;
  } else if (castSpeedEffect(action.descriptionCn)) {
    const speed = castSpeedEffect(action.descriptionCn)!;
    const lock = action.animationLock || project.weaveLock;
    math = `能力技硬直 ${fmtTime(lock)}s。之后 ${fmtTime(speed.duration)}s 内，魔法咏唱时间缩短 ${fmtTime(speed.cut)}s。原来 2.5 秒以内的咏唱会变成即时，这段时间可以插入更多能力技。`;
  } else {
    const lock = action.animationLock || project.weaveLock;
    math = action.buff
      ? `能力技硬直 ${fmtTime(lock)}s。会挂上 ${action.buff.duration}s 的${action.buff.party ? "团队" : ""}强化，时间轴底部会画出持续线。`
      : `能力技硬直 ${fmtTime(lock)}s，插在当前 GCD 的窗口里。`;
  }
  return (
    <>
      <strong>{name}</strong>
      <p>{math}</p>
      {text && <p className="desc">{text}</p>}
    </>
  );
}

function categoryText(action: Action) {
  if (action.pet) return petName(action) + (action.pet === "command" ? "指令" : "技能");
  if (action.category === "ability" && isGcd(action)) return "能力 · GCD";
  if (action.roleAction) return "职能";
  if (action.category === "weaponskill") return "战技";
  if (action.category === "spell") return "魔法";
  if (action.category === "item") return "药品";
  return "能力";
}

function groupJobs() {
  const order: { role: JobRoleSafe; label: string }[] = [
    { role: "tank", label: "防护" },
    { role: "healer", label: "治疗" },
    { role: "melee", label: "近战" },
    { role: "ranged", label: "远程" },
    { role: "caster", label: "魔法" },
  ];
  return order.map((group) => ({
    ...group,
    jobs: jobs.filter((job) => job.role === group.role),
  }));
}

type JobRoleSafe = (typeof jobs)[number]["role"];
