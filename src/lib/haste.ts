import type { Action, PrepullAbility, WeaveEntry } from "../types";

export function passiveHaste(job: string, level: number) {
  if (job === "ninja") return level >= 45 ? 15 : 0;
  if (job === "monk") return level >= 76 ? 20 : level >= 40 ? 15 : level >= 20 ? 10 : 5;
  return 0;
}

export function hasteTime(seconds: number, percent: number) {
  return percent ? Math.floor(seconds * (100 - percent) + 1e-7) / 100 : seconds;
}

type SpeedBuff = { sourceId: string; start: number; end: number; percent: number; cn: string; en: string; icon: string };
type Song = { start: number; army: boolean; gains: number[] };
const VIPER_SPEED = new Set(["Swiftskin's Sting", "Swiftskin's Bite", "Swiftskin's Coil", "Swiftskin's Den"]);
const SAM_COMBO = new Set(["Hakaze", "Gyofu", "Fuga", "Fuko", "Jinpu", "Shifu", "Gekko", "Kasha", "Mangetsu", "Oka", "Yukikaze"]);
const SONGS = new Set(["Army's Paeon", "Mage's Ballad", "The Wanderer's Minuet"]);

/** Only the chosen repertoire gains are scheduled; a random proc is never guaranteed. */
export function repertoireGains(times: unknown): number[] {
  if (!Array.isArray(times)) return [];
  return [...new Set(times.filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n < 45))]
    .sort((a, b) => a - b).slice(0, 4);
}

export class JobSpeed {
  readonly buffs: SpeedBuff[] = [];
  private songs: Song[] = [];
  private meikyo: { start: number; remaining: number }[] = [];
  private combo = { en: "", expires: 0 };

  constructor(private level: number) {}

  ability(action: Action, start: number, entry: WeaveEntry | PrepullAbility) {
    if (action.en === "Meikyo Shisui") this.meikyo.push({ start, remaining: 3 });
    if (SONGS.has(action.en)) {
      this.songs.push({ start, army: action.en === "Army's Paeon", gains: repertoireGains(entry.repertoire) });
      this.songs.sort((a, b) => a.start - b.start);
    }
  }

  at(action: Action, time: number) {
    if (action.fixedGcd || action.pet) return 0;
    if (action.jobId === "bard") return this.songHaste(time);
    const buff = this.buffs.find(b => b.start <= time && time < b.end);
    return buff?.percent ?? 0;
  }

  private songHaste(time: number) {
    let lastArmy: Song | undefined;
    let museUntil = -Infinity, muse = 0;
    for (const song of this.songs) {
      if (song.start > time) break;
      if (lastArmy && this.level >= 78 && song.start < lastArmy.start + 75) {
        const elapsed = song.start - lastArmy.start;
        const stacks = lastArmy.gains.filter(t => t < elapsed).length;
        muse = [0, 1, 2, 4, 12][stacks];
        museUntil = song.start + 10;
      }
      lastArmy = song.army ? song : undefined;
    }
    const elapsed = lastArmy ? time - lastArmy.start : Infinity;
    const stacks = elapsed < 45 ? lastArmy?.gains.filter(t => t <= elapsed).length ?? 0 : 0;
    return Math.max(stacks * 4, time < museUntil ? muse : 0);
  }

  gcd(action: Action, sourceId: string, start: number, resolved: number) {
    let percent: number;
    if (action.jobId === "samurai") {
      const prev = start < this.combo.expires ? this.combo.en : "";
      const meikyo = this.meikyo.filter(w => w.start <= start && start < w.start + 20).at(-1);
      const bypass = !!meikyo && meikyo.remaining > 0;
      // Iaijutsu and Ogi do not use a Meikyo stack or interrupt the combo.
      if (meikyo && bypass && (SAM_COMBO.has(action.en) || action.en === "Enpi")) meikyo.remaining--;
      if (SAM_COMBO.has(action.en)) this.combo = { en: action.en, expires: resolved + 30 };
      const fuka = (action.en === "Shifu" && (bypass || prev === "Hakaze" || prev === "Gyofu"))
        || (action.en === "Oka" && (bypass || prev === "Fuga" || prev === "Fuko"))
        || (action.en === "Kasha" && bypass);
      if (!fuka) return;
      percent = this.level >= 78 ? 13 : 10;
    } else if (action.jobId === "viper" && VIPER_SPEED.has(action.en)) {
      percent = 15;
    } else return;
    const last = this.buffs.at(-1);
    if (last) last.end = Math.min(last.end, resolved);
    this.buffs.push({
      sourceId, start: resolved, end: resolved + 40, percent, icon: action.icon,
      cn: action.jobId === "samurai" ? "风花" : "疾速", en: action.jobId === "samurai" ? "Fuka" : "Swiftscaled",
    });
  }
}
