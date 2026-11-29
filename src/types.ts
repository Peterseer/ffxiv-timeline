export type Lang = "cn" | "en";

export type Category = "weaponskill" | "spell" | "ability" | "item";

export type JobRole = "tank" | "healer" | "melee" | "ranged" | "caster";

export type JobInfo = {
  id: string;
  cn: string;
  en: string;
  abbr: string;
  role: JobRole;
  color: string;
};

export type BuffInfo = {
  duration: number;
  party: boolean;
  labelCn: string;
  labelEn: string;
};

export type Action = {
  id: string;
  cn: string;
  en: string;
  level: number;
  category: Category;
  cast: number;
  recast: number;
  icon: string;
  descriptionCn: string;
  descriptionEn: string;
  roleAction: boolean;
  hotbar: boolean;
  jobId: string;
  animationLock: number;
  /** 固定的公共复唱（印、忍术、舞步），独立于充能时间和攻速。 */
  fixedGcd?: number;
  /** 能力技本身有独立冷却，同时会触发普通战技的公共复唱。 */
  usesWeaponskillGcd?: boolean;
  pet?: "action" | "command";
  family?: { cn: string; en: string };
  buff: BuffInfo | null;
};

export type WeaveEntry = {
  id: string;
  actionId: string;
  /** 从当前 GCD 的能力技窗口起算的格位；留空沿用顺序紧排。 */
  slot?: number;
  /** 按下时刻，相对于所属 GCD 起点。省略时自动居中。 */
  offset?: number;
  /** 军神的赞美歌生效后，手动指定的诗心触发秒数。 */
  repertoire?: number[];
  /** 同一个格子里的其他选项，显示时用斜线隔开 */
  alts?: string[];
  /** null 跟随技能自动判断；0 不画持续条；正数为手动秒数 */
  buffSeconds: number | null;
};

/** 开怪前单独按下的能力技。lead 是开怪前的秒数，0 表示开怪瞬间按下。 */
export type PrepullAbility = {
  id: string;
  actionId: string;
  lead: number;
  repertoire?: number[];
  alts?: string[];
  buffSeconds: number | null;
};

export type GcdEntry = {
  id: string;
  actionId: string;
  prepull: boolean;
  /** null 表示用咏唱时间，让读条在开怪瞬间结束 */
  lead: number | null;
  /** 第一发开怪后即时战技在可用时刻基础上再延后多少秒。 */
  pullDelay?: number;
  instant: boolean;
  /** 同一个格子里的其他选项，显示时用斜线隔开 */
  alts?: string[];
  buffSeconds: number | null;
  weaves: WeaveEntry[];
};

export type Project = {
  id: string;
  title: string;
  createdAt: number | null;
  updatedAt: number | null;
  favorite: boolean;
  jobId: string;
  level: number;
  patch: string;
  /** 一套 2.50 秒战技在当前技速下的实际间隔 */
  weaponGcd: number;
  spellGcd: number;
  linkSpellGcd: boolean;
  weaveLock: number;
  lang: Lang;
  entries: GcdEntry[];
  prepulls: PrepullAbility[];
};

export type Selection =
  | { kind: "gcd"; id: string }
  | { kind: "weave"; id: string; parentId: string }
  | { kind: "prepull"; id: string }
  | null;

export type SlotRef = Exclude<Selection, null>;

/** 从技能列表拖进时间轴时的落点。 */
export type InsertTarget =
  | { kind: "gcd-place"; beforeId: string | null; prepull: boolean }
  | { kind: "pull-delay"; id: string; seconds: number }
  | { kind: "weave"; parentId: string; beforeWeaveId: string | null; slot: number; offset?: number }
  | { kind: "prepull-ability"; lead: number };
