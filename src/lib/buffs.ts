import type { BuffInfo } from "../types";

const EXCLUDE = new Set([
  "龙剑",
  "整备",
  "贤者的叙事谣",
  "军神的赞美歌",
  "放浪神的小步舞曲",
  "生杀予夺",
  "纷乱箭",
  "命水",
]);

type ChargedCastName = "Acceleration" | "Swiftcast" | "Triplecast";
export type ChargedCast = { name: ChargedCastName; duration: number; stacks: number; priority: number };
export const chargedCasts: Partial<Record<string, ChargedCast>> = {
  Acceleration: { name: "Acceleration", duration: 20, stacks: 1, priority: 0 },
  Swiftcast: { name: "Swiftcast", duration: 10, stacks: 1, priority: 1 },
  Triplecast: { name: "Triplecast", duration: 15, stacks: 3, priority: 2 },
};

/** Wording that doesn't say "伤害提高" directly, but is still a burst or raid buff. */
const FORCE: Record<string, { duration: number; party: boolean }> = {
  战逃反应: { duration: 20, party: false },
  战斗连祷: { duration: 20, party: true },
  战斗之声: { duration: 20, party: true },
  占卜: { duration: 20, party: true },
  义结金兰: { duration: 20, party: true },
  神秘环: { duration: 20, party: true },
  灼热之光: { duration: 20, party: true },
  鼓励: { duration: 20, party: true },
  星空构想: { duration: 20, party: true },
  技巧舞步结束: { duration: 20, party: true },
  标准舞步结束: { duration: 60, party: true },
  结束动作: { duration: 60, party: true },
  光明神的最终乐章: { duration: 20, party: true },
  连环计: { duration: 20, party: true },
  进攻之探戈: { duration: 20, party: true },
  猛者强击: { duration: 20, party: false },
  猛枪: { duration: 20, party: false },
  红莲极意: { duration: 20, party: false },
  无情: { duration: 20, party: false },
  原初的解放: { duration: 15, party: false },
  狂暴: { duration: 15, party: false },
  安魂祈祷: { duration: 30, party: false },
  绝对统治: { duration: 30, party: false },
  武神枪: { duration: 20, party: false },
  夺取: { duration: 20, party: true },
  介毒之术: { duration: 20, party: true },
  攻其不备: { duration: 15, party: false },
  百雷铳: { duration: 15, party: false },
  黑魔纹: { duration: 20, party: false },
  神速咏唱: { duration: 15, party: false },
};

function autoBuff(text: string): { duration: number; party: boolean } | null {
  if (/弹唱|若自身已经附加|最多可延长/.test(text)) return null;
  const lines = text.split(/\n/).map((s) => s.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/受暴击.*影响时/.test(line)) continue;
    const good =
      /发动攻击造成的伤害提高|攻击造成的伤害提高|攻击伤害提高|所受伤害提高|暴击发动率(?:和直击发动率)?提高|直击发动率提高|被暴击率提高/.test(
        line,
      );
    if (!good) continue;
    if (/伤害减轻|伤害降低|1次|一次|下一次|下一发/.test(line)) continue;
    const window = lines.slice(Math.max(0, i - 2), i + 3).join("\n");
    if (/预备/.test(line) && !/伤害提高|暴击发动率|直击发动率|被暴击/.test(line)) continue;
    const matched = window.match(/持续时间[:：]\s*(\d+(?:\.\d+)?)\s*秒/);
    if (!matched) continue;
    const duration = Number(matched[1]);
    if (!duration || duration > 60) continue;
    return { duration, party: /队员|周围/.test(window) };
  }
  return null;
}

/** 光速一类效果：持续时间内，魔法咏唱时间缩短固定秒数。 */
export function castSpeedEffect(descriptionCn: string): { cut: number; duration: number } | null {
  const cut = descriptionCn.match(/咏唱时间缩短\s*(\d+(?:\.\d+)?)\s*秒/);
  const duration = descriptionCn.match(/持续时间[:：]\s*(\d+(?:\.\d+)?)\s*秒/);
  if (!cut || !duration) return null;
  return { cut: Number(cut[1]), duration: Number(duration[1]) };
}

export function detectBuff(cn: string, en: string, descriptionCn: string, item = false): BuffInfo | null {
  if (item) {
    return { duration: 30, party: false, labelCn: "强化药", labelEn: "Medicated" };
  }
  if (EXCLUDE.has(cn)) return null;
  const charged = chargedCasts[en];
  if (charged) return { duration: charged.duration, party: false, labelCn: cn, labelEn: en };
  const speed = castSpeedEffect(descriptionCn);
  if (speed) {
    return { duration: speed.duration, party: false, labelCn: cn, labelEn: en };
  }
  const found = FORCE[cn] ?? autoBuff(descriptionCn);
  if (!found) return null;
  return {
    duration: found.duration,
    party: found.party,
    labelCn: cn,
    labelEn: en,
  };
}
