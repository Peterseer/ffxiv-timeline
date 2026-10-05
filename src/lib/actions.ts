import raw from "../data/actions.json";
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
};

type RawFile = {
  jobs: JobInfo[];
  actions: Record<string, RawAction[]>;
};

const data = raw as RawFile;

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
  const list = (data.actions[jobId] ?? []).map((action): Action => ({
    ...action,
    jobId,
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

export function buffLabel(action: Action, lang: Lang) {
  if (action.category === "item") return lang === "cn" ? "强化药" : "Medicated";
  if (action.buff) return lang === "cn" ? action.buff.labelCn : action.buff.labelEn;
  return displayName(action, lang);
}
