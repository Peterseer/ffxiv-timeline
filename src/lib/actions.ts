import raw from "../data/actions.json";
import derived from "../data/derived-actions.json";
import { detectBuff } from "./buffs";

import type { Action, JobInfo, Lang } from "../types";

type RawAction = {
  id: string;
  cn: string;
  en: string;
  level: number;
  category: "weaponskill" | "spell" | "ability";
  cast: number;
  recast: number;
  icon: string;
  descriptionCn: string;
  descriptionEn: string;
  roleAction: boolean;
  hotbar: boolean;
} & Pick<Action, "fixedGcd" | "usesWeaponskillGcd" | "pet">;

type RawFile = {
  jobs: JobInfo[];
  actions: Record<string, RawAction[]>;
};

const data = raw as RawFile;
const special = derived as Record<string, RawAction[]>;
const families: Record<string, { cn: string; en: string }> = {
  ninja: { cn: "忍术", en: "Ninjutsu" },
  samurai: { cn: "居合术", en: "Iaijutsu" },
  dancer: { cn: "舞步", en: "Dance Steps" },
};
const fixedIntervals: Record<string, number> = {
  Ten: 0.5, Chi: 0.5, Jin: 0.5, Ninjutsu: 1.5,
  "Standard Step": 1.5, "Technical Step": 1.5,
  "Standard Finish": 1.5, "Technical Finish": 1.5,
  "Heat Blast": 1.5, "Blazing Shot": 1.5, "Auto Crossbow": 1.5,
  "Void Reaping": 1.5, "Cross Reaping": 1.5, "Grim Reaping": 1.5,
};

export const jobs: JobInfo[] = data.jobs;

export function jobById(id: string) {
  return jobs.find((job) => job.id === id) ?? jobs[0];
}

export function jobIcon(id: string) {
  return `/icons/jobs/${id}.png`;
}

const potions: Omit<Action, "jobId">[] = [
  {
    id: "item-str",
    cn: "刚力爆发药",
    en: "Tincture of Strength",
    level: 1,
    category: "item",
    cast: 0,
    recast: 270,
    icon: "icons/potion-str.png",
    descriptionCn: "爆发药。获得强化药状态，造成的伤害提高。持续时间：30秒。动画硬直与普通能力技一致。",
    descriptionEn: "Medicated. Damage dealt is increased. Duration: 30s. Animation lock matches abilities.",
    roleAction: false,
    hotbar: true,
    animationLock: 0,
    buff: detectBuff("刚力爆发药", "Tincture of Strength", "", true),
  },
  {
    id: "item-dex",
    cn: "巧力爆发药",
    en: "Tincture of Dexterity",
    level: 1,
    category: "item",
    cast: 0,
    recast: 270,
    icon: "icons/potion-dex.png",
    descriptionCn: "爆发药。获得强化药状态，造成的伤害提高。持续时间：30秒。动画硬直与普通能力技一致。",
    descriptionEn: "Medicated. Damage dealt is increased. Duration: 30s.",
    roleAction: false,
    hotbar: true,
    animationLock: 0,
    buff: detectBuff("巧力爆发药", "Tincture of Dexterity", "", true),
  },
  {
    id: "item-int",
    cn: "智力爆发药",
    en: "Tincture of Intelligence",
    level: 1,
    category: "item",
    cast: 0,
    recast: 270,
    icon: "icons/potion-int.png",
    descriptionCn: "爆发药。获得强化药状态，造成的伤害提高。持续时间：30秒。动画硬直与普通能力技一致。",
    descriptionEn: "Medicated. Damage dealt is increased. Duration: 30s.",
    roleAction: false,
    hotbar: true,
    animationLock: 0,
    buff: detectBuff("智力爆发药", "Tincture of Intelligence", "", true),
  },
  {
    id: "item-mnd",
    cn: "精神爆发药",
    en: "Tincture of Mind",
    level: 1,
    category: "item",
    cast: 0,
    recast: 270,
    icon: "icons/potion-mnd.png",
    descriptionCn: "爆发药。获得强化药状态，造成的伤害提高。持续时间：30秒。动画硬直与普通能力技一致。",
    descriptionEn: "Medicated. Damage dealt is increased. Duration: 30s.",
    roleAction: false,
    hotbar: true,
    animationLock: 0,
    buff: detectBuff("精神爆发药", "Tincture of Mind", "", true),
  },
];

const cache = new Map<string, Action[]>();

export function actionsForJob(jobId: string): Action[] {
  const hit = cache.get(jobId);
  if (hit) return hit;
  const base = data.actions[jobId] ?? [];
  const extra = (special[jobId] ?? []).map(action => ({ ...action, family: families[jobId] }));
  const ordered = [...base.filter(a => !a.roleAction), ...extra, ...base.filter(a => a.roleAction)];
  const list = ordered.map((action): Action => ({
    ...action,
    jobId,
    // The Monk guide prints GCDs with level 76 Greased Lightning already applied (2s / 4s).
    recast: jobId === "monk" && action.category === "weaponskill" ? action.recast / 0.8 : action.recast,
    fixedGcd: action.fixedGcd ?? fixedIntervals[action.en],
    animationLock: 0,
    buff: detectBuff(action.cn, action.en, action.descriptionCn),
  }));
  const withPotions = [...list, ...potions.map((potion) => ({ ...potion, jobId }))];
  cache.set(jobId, withPotions);
  return withPotions;
}

export function actionMap(jobId: string) {
  return new Map(actionsForJob(jobId).map((action) => [action.id, action]));
}

export function displayName(action: Action, lang: Lang) {
  return lang === "cn" ? action.cn : action.en;
}

export function petName(action: Action) {
  if (action.jobId === "machinist") return action.en === "Rook Overload" ? "炮塔" : "自走人偶";
  return "召唤兽";
}

export function buffLabel(action: Action, lang: Lang) {
  if (action.category === "item") return lang === "cn" ? "强化药" : "Medicated";
  if (action.buff) return lang === "cn" ? action.buff.labelCn : action.buff.labelEn;
  return displayName(action, lang);
}
