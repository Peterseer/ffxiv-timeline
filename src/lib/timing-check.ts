import { castLength, gcdInterval, planTimeline, visualTimeScale, weaveSlotCenter, weaveSlots, weaveDrop, weaveRange } from "./timing.ts";
import type { Action, GcdEntry } from "../types";
import { actionMap, actionsForJob } from "./actions";
import { libraryFile, mergeLibrary, normalizeProject } from "./storage";

function assert(cond: boolean, message: string) {
  if (!cond) throw new Error(message);
}

function fake(partial: Partial<Action> & Pick<Action, "id" | "category" | "cast" | "recast">): Action {
  return {
    cn: partial.id,
    en: partial.id,
    level: 1,
    icon: "",
    descriptionCn: "",
    descriptionEn: "",
    roleAction: false,
    hotbar: true,
    jobId: "paladin",
    animationLock: 0,
    buff: null,
    ...partial,
  };
}

const lock = 0.7;
const instant = fake({ id: "fb", category: "weaponskill", cast: 0, recast: 2.5 });
const spirit = fake({ id: "hs", category: "spell", cast: 1.5, recast: 2.5 });
const pot = fake({
  id: "item-str",
  category: "item",
  cast: 0,
  recast: 270,
  animationLock: 0,
  buff: { duration: 30, party: false, labelCn: "强化药", labelEn: "Medicated" },
});

assert(gcdInterval(instant, 2.5, 2.5) === 2.5, "base gcd");
assert(castLength(spirit, 2.4, false) === 1.44, "scaled cast");
assert(gcdInterval(spirit, 2.5, 2.4) === 2.4, "scaled spell gcd");
assert(weaveSlots(2.5 - 0.7, lock) === 2, "instant 2.5 fits 2");
assert(weaveSlots(2.4 - 1.44, lock) === 1, "1.44 cast in 2.4 fits 1");
assert(weaveSlots(8 - 5, lock) === 2, "even a long GCD allows at most two abilities");
assert(weaveSlots(3.3, 0.5) === 2, "3.3s Comet at 0.5s ability lock still has two slots");
assert(weaveSlots(2.5 - 2.5, lock) === 0, "full cast fits 0");

const entries: GcdEntry[] = [
  { id: "a", actionId: "hs", prepull: true, lead: 1.75, instant: false, buffSeconds: null, weaves: [] },
  {
    id: "b",
    actionId: "fb",
    prepull: false,
    lead: null,
    instant: false,
    buffSeconds: null,
    weaves: [{ id: "p", actionId: "item-str", buffSeconds: null }],
  },
];
const map = new Map<string, Action>([
  ["hs", spirit],
  ["fb", instant],
  ["item-str", pot],
]);
const plan = planTimeline(entries, map, 2.5, 2.5, lock, (action) =>
  action.category === "item" ? "Medicated" : action.en,
);
assert(plan.gcds[0].time === -1.75, `prepull ${plan.gcds[0].time}`);
assert(plan.gcds[0].slots === 1, `prepull slots ${plan.gcds[0].slots}`);
assert(plan.gcds[1].time === 0.75, `next gcd ${plan.gcds[1].time}`);
assert(plan.gcds[1].slots === 2, "fast blade slots");
assert(plan.gcds[1].clip === 0, `potion should fit, clip ${plan.gcds[1].clip}`);
assert(plan.buffs[0]?.label === "Medicated", "potion buff");
assert(Math.abs(plan.buffs[0].start - 1.72) < 0.02, `potion starts after it is used, got ${plan.buffs[0].start}`);
assert(Math.abs(plan.buffs[0].end - plan.buffs[0].start - 30) < 0.01, "30s medicated");

const lightspeed = fake({
  id: "ls",
  cn: "光速",
  en: "Lightspeed",
  category: "ability",
  cast: 0,
  recast: 60,
  descriptionCn: "一定时间内，自身的魔法咏唱时间缩短2.5秒\n持续时间：15秒",
  buff: { duration: 15, party: false, labelCn: "光速", labelEn: "Lightspeed" },
});
const malefic = fake({ id: "mal", cn: "凶星", category: "spell", cast: 1.5, recast: 2.5 });
const raise = fake({ id: "asc", cn: "生辰", category: "spell", cast: 8, recast: 2.5 });
const lsEntries: GcdEntry[] = [
  {
    id: "g0",
    actionId: "fb",
    prepull: false,
    lead: null,
    instant: false,
    buffSeconds: null,
    weaves: [{ id: "ls1", actionId: "ls", buffSeconds: null }],
  },
  ...Array.from({ length: 7 }, (_, index) => ({
    id: `g${index + 1}`,
    actionId: "mal",
    prepull: false,
    lead: null,
    instant: false,
    buffSeconds: null,
    weaves: [],
  })),
];
const lsPlan = planTimeline(
  lsEntries,
  new Map([
    ["fb", instant],
    ["ls", lightspeed],
    ["mal", malefic],
  ]),
  2.5,
  2.5,
  lock,
  (action) => action.cn,
);
const lsBuff = lsPlan.buffs.find((buff) => buff.label === "光速");
assert(lsBuff != null && Math.abs(lsBuff.start - 0.98) < 0.02 && Math.abs(lsBuff.end - lsBuff.start - 15) < 0.01, "lightspeed 15s after use");
assert(lsPlan.gcds[1].cast === 0 && lsPlan.gcds[1].slots === 2, `first spell under lightspeed ${lsPlan.gcds[1].cast}/${lsPlan.gcds[1].slots}`);
assert(lsPlan.gcds[6].time === 15 && lsPlan.gcds[6].cast === 0, `still instant at 15s, cast ${lsPlan.gcds[6].cast}`);
assert(lsPlan.gcds[7].time === 17.5 && lsPlan.gcds[7].cast === 1.5 && lsPlan.gcds[7].slots === 1, `expired cast ${lsPlan.gcds[7].cast}`);
const raisePlan = planTimeline(
  [
    lsEntries[0],
    { id: "raise", actionId: "asc", prepull: false, lead: null, instant: false, buffSeconds: null, weaves: [] },
  ],
  new Map([
    ["fb", instant],
    ["ls", lightspeed],
    ["asc", raise],
  ]),
  2.5,
  2.5,
  lock,
  (action) => action.cn,
);
assert(raisePlan.gcds[1].cast === 5.5, `8s cast becomes 5.5, got ${raisePlan.gcds[1].cast}`);

const prepullPlan = planTimeline(
  [
    {
      id: "mal0",
      actionId: "mal",
      prepull: false,
      lead: null,
      instant: false,
      buffSeconds: null,
      weaves: [],
    },
  ],
  new Map([
    ["mal", malefic],
    ["ls", lightspeed],
  ]),
  2.5,
  2.5,
  lock,
  (action) => action.cn,
  [{ id: "pre-ls", actionId: "ls", lead: 2, buffSeconds: null }],
);
assert(prepullPlan.prepulls[0]?.time === -2, `prepull ability at ${prepullPlan.prepulls[0]?.time}`);
const preBuff = prepullPlan.buffs.find((buff) => buff.label === "光速");
assert(preBuff != null && Math.abs(preBuff.start - (-1.3)) < 0.02 && Math.abs(preBuff.end - preBuff.start - 15) < 0.01, "prepull lightspeed starts after its lock");
assert(prepullPlan.gcds[0].cast === 0 && prepullPlan.gcds[0].slots === 2, `spell after prepull lightspeed ${prepullPlan.gcds[0].cast}/${prepullPlan.gcds[0].slots}`);

const early = visualTimeScale([
  { time: -15, footprint: 2.5 },
  { time: -1.75, footprint: 2.5 },
]);
assert(Math.abs(early(-15) - (-4.25)) < 0.02, `early skill stays one gcd away, got ${early(-15)}`);
assert(Math.abs(early(-1.75) - (-1.75)) < 0.02, "near prepull keeps its real offset");
assert(Math.abs(early(0)) < 0.02 && Math.abs(early(2.5) - 2.5) < 0.02, "pull and later times stay real");
assert(Math.abs(early(-14.3) - (-3.55)) < 0.02, `buff still starts just after the early press, got ${early(-14.3)}`);
const close = visualTimeScale([
  { time: -2, footprint: 2.5 },
]);
assert(Math.abs(close(-2) - (-2)) < 0.02, "a two second lead is already a normal gap");


function gcd(id: string, actionId: string, weaves: GcdEntry["weaves"] = []): GcdEntry {
  return { id, actionId, prepull: false, lead: null, instant: false, buffSeconds: null, weaves };
}
function ability(id: string, actionId: string) {
  return { id, actionId, buffSeconds: null, lead: 1 };
}
for (const jobId of ["paladin", "blackmage", "whitemage", "pictomancer"]) {
  const potion = actionsForJob(jobId).find((action) => action.id === "item-str");
  assert(potion?.cn === "刚力爆发药" && potion.animationLock === 0, "potion name and default lock");
}
const blmActions = actionMap("blackmage");
const blmPlan = planTimeline(
  [gcd("fire1", "blackmage-job-02"), gcd("fire2", "blackmage-job-02")],
  blmActions, 2.5, 2.5, lock, (action) => action.cn,
  [ability("ley", "blackmage-job-18")],
);
assert(blmPlan.gcds[0].cast === 1.7 && blmPlan.gcds[0].span === 2.13, "Ley Lines reduces cast and recast by 15%");
assert(blmPlan.gcds[1].time === 2.13, "Ley Lines changes GCD placement");

const whmActions = actionMap("whitemage");
const whmPlan = planTimeline(
  [gcd("stone1", "whitemage-job-01"), gcd("stone2", "whitemage-job-01")],
  whmActions, 2.5, 2.5, lock, (action) => action.cn,
  [ability("presence", "whitemage-job-08")],
);
assert(whmPlan.gcds[0].cast === 1.2 && whmPlan.gcds[0].span === 2, "Presence of Mind reduces cast and recast by 20%");
assert(whmPlan.gcds[1].time === 2, "Presence of Mind changes GCD placement");
assert(whmPlan.buffs.some((buff) => buff.label === "神速咏唱"), "Presence of Mind buff is visible");

const pctActions = actionMap("pictomancer");
const pctPlan = planTimeline(
  [
    gcd("red1", "pictomancer-job-01"),
    gcd("holy", "pictomancer-job-32"),
    gcd("comet", "pictomancer-job-36"),
    gcd("red2", "pictomancer-job-01"),
    gcd("prism", "pictomancer-job-43"),
    gcd("red3", "pictomancer-job-01"),
  ],
  pctActions, 2.5, 2.5, lock, (action) => action.cn,
  [ability("muse", "pictomancer-job-31")],
);
assert(pctPlan.gcds[0].cast === 1.13 && pctPlan.gcds[0].span === 1.88, "Hyperphantasia speeds up color spells");
assert(pctPlan.gcds[1].cast === 0 && pctPlan.gcds[1].span === 2.5, "Holy spends a stack without getting speed");
assert(pctPlan.gcds[2].cast === 0 && pctPlan.gcds[2].span === 3.3, "Comet spends a stack without getting speed");
assert(pctPlan.gcds[4].span === 1.88, "fifth spell still gets speed");
assert(pctPlan.gcds[5].cast === 1.5 && pctPlan.gcds[5].span === 2.5, "sixth spell has no stacks");
const hyper = pctPlan.buffs.find((buff) => buff.label === "绘灵幻景");
const muse = pctPlan.buffs.find((buff) => buff.label === "星空构想");
assert(hyper != null && hyper.end < hyper.start + 30, "Hyperphantasia line ends when charges are spent");
assert(muse != null && Math.abs(muse.end - muse.start - 20) < 0.01, "Starry Muse party buff retains 20s");

const cometMap = new Map(pctActions);
cometMap.set("ogcd", fake({ id: "ogcd", category: "ability", cast: 0, recast: 30 }));
const cometPlan = planTimeline(
  [gcd("comet-only", "pictomancer-job-36", [
    { id: "w1", actionId: "ogcd", buffSeconds: null },
    { id: "w2", actionId: "ogcd", buffSeconds: null },
    { id: "w3", actionId: "ogcd", buffSeconds: null },
  ]), gcd("after-comet", "pictomancer-job-01")],
  cometMap, 2.5, 2.5, 0.5, (action) => action.cn,
);
assert(cometPlan.gcds[0].windowStart === cometPlan.gcds[0].time, "instant GCD has no hard lock");
assert(cometPlan.gcds[0].slots === 2, "Comet has only two ability slots");
assert(Math.abs(weaveSlotCenter(0, 3.3, 2, 0) - 0.825) < 0.001, "first equal slot center");
assert(Math.abs(weaveSlotCenter(0, 3.3, 2, 1) - 2.475) < 0.001, "second equal slot center");
assert(Math.abs(cometPlan.gcds[0].weaves[0].time + 0.25 - 0.825) < 0.01, "first ability centered in first half");
assert(Math.abs(cometPlan.gcds[0].weaves[1].time + 0.25 - 2.475) < 0.01, "second ability centered in second half");
assert(cometPlan.gcds[0].weaves[2].clips && cometPlan.gcds[1].time > 3.3, "third existing ability clips next GCD");

const pldActions = actionMap("paladin");
for (const oath of ["paladin-job-25", "paladin-job-38"]) {
  const pldPlan = planTimeline(
    [
      gcd("hs1", "paladin-job-23"), gcd("conf", "paladin-job-31"),
      gcd("faith", "paladin-job-34"), gcd("truth", "paladin-job-35"),
      gcd("hs2", "paladin-job-23"),
    ],
    pldActions, 2.5, 2.5, lock, (action) => action.cn,
    [ability("oath", oath)],
  );
  assert(pldPlan.gcds[0].cast === 0 && pldPlan.gcds[4].cast === 1.5, "Requiescat applies to four spells");
  const oathBuff = pldPlan.buffs.find((buff) => buff.sourceId === "oath");
  assert(oathBuff != null && Math.abs(oathBuff.end - pldPlan.gcds[3].time) < 0.01, "Requiescat line ends after fourth spell");
}
function run(job: string, entries: GcdEntry[], level = 100) {
  return planTimeline(entries, actionMap(job), 2.5, 2.5, lock, a => a.cn, [], level);
}
function sequence(...actions: string[]) {
  return actions.map((id, index) => gcd(String(index), id));
}
function placed(id: string, actionId: string, offset?: number) {
  return { id, actionId, buffSeconds: null, offset };
}

const nin = actionMap("ninja").get("ninja-job-01")!;
assert(gcdInterval(nin, 2.5, 2.5, 44) === 2.5, "no ninja haste before level 45");
assert(gcdInterval(nin, 2.5, 2.5, 45) === 2.12, "Ninja 15% haste truncates at 2.12s");
const mudras = run("ninja", sequence("ninja-job-09", "ninja-job-11", "ninja-job-15", "ninja-suiton", nin.id));
assert(mudras.gcds.map(g => g.time).join(",") === "0,0.5,1,1.5,3", "three mudra + fixed 1.5s ninjutsu");

const monk = actionsForJob("monk")[0];
for (const [level, interval] of [[1, 2.37], [20, 2.25], [40, 2.12], [76, 2]]) {
  assert(gcdInterval(monk, 2.5, 2.5, level) === interval, "Greased Lightning at level " + level);
}
const sam = run("samurai", sequence("samurai-job-01", "samurai-job-05", "samurai-tendo-setsugekka", "samurai-tendo-kaeshi-setsugekka"));
assert(sam.gcds[1].span === 2.5, "Shifu does not speed its own GCD");
assert(sam.gcds[2].cast === 1.13 && sam.gcds[2].span === 2.17 && sam.gcds[3].cast === 0, "Fuka speeds Iaijutsu; Kaeshi stays instant");
const noCombo = run("samurai", sequence("samurai-job-05", "samurai-midare-setsugekka"));
assert(noCombo.gcds[1].cast === 1.3, "uncomboed Shifu does not grant Fuka");
const vpr = run("viper", sequence("viper-job-05", "viper-job-01"));
assert(vpr.gcds[0].span === 2.5 && vpr.gcds[1].span === 2.12, "Swiftscaled starts after its source");

const brd = actionsForJob("bard");
const shot = brd[0].id;
const song = brd.find(a => a.en === "Army's Paeon")!.id;
const ballad = brd.find(a => a.en === "Mage's Ballad")!.id;
const brdPlan = run("bard", [
  gcd("0", shot, [{ ...placed("song", song), repertoire: [1, 2, 3, 4] }]),
  gcd("1", shot), gcd("2", shot), gcd("3", shot, [placed("ballad", ballad)]), gcd("4", shot),
]);
assert(brdPlan.gcds[1].span === 2.4 && brdPlan.gcds[3].span === 2.1 && brdPlan.gcds[4].span === 2.2, "Repertoire and four-stack Army's Muse");

const fastBlade = "paladin-job-01";
const delayed = run("paladin", [
  { ...gcd("opener", fastBlade, [placed("potion", "item-str", 1)]), pullDelay: 0.18 },
  { ...gcd("second", fastBlade), pullDelay: 0.9 },
]);
assert(delayed.gcds[0].canDelayPull && !delayed.gcds[1].canDelayPull, "only the first post-pull weaponskill can be nudged");
assert(delayed.gcds[0].time === 0.18 && delayed.gcds[1].time === 2.68, "opener nudge moves the rotation once");
assert(delayed.gcds[0].weaves[0].time === 1.18 && delayed.buffs[0].start === 1.88, "weaves and their effects follow the opener");
const castOpener = run("paladin", [{ ...gcd("casting", "paladin-job-23"), pullDelay: 0.6 }]);
assert(!castOpener.gcds[0].canDelayPull && castOpener.gcds[0].time === 0, "a stored weaponskill nudge does not delay a spell");
const afterPrecast = run("paladin", [
  { ...gcd("precast", "paladin-job-23"), prepull: true, lead: 1.75 },
  { ...gcd("opener", fastBlade), pullDelay: 0.1 },
]);
assert(afterPrecast.gcds[0].time === -1.75 && afterPrecast.gcds[0].weaveEnd === 0.85 && afterPrecast.gcds[1].time === 0.85,
  "precast remains fixed and the first weaponskill can move after its recast");
const late = run("paladin", [
  gcd("g", fastBlade, [placed("a", "item-str", 7)]),
  gcd("next", fastBlade, [placed("b", "item-dex", 0)]),
]);
assert(late.gcds[0].weaves[0].time === 2.25 && late.gcds[1].time === 2.5 && !late.gcds[0].weaves[0].clips, "latest legal press keeps GCD timing");
assert(late.buffs[0].start === 2.95 && late.gcds[1].weaves[0].time === 2.95, "lock and buff timing follow the actual press across GCDs");
assert(late.gcds[0].weaves[0].slot === 1, "a late single weave leaves the first ghost slot open");
const castPlan = run("paladin", [gcd("0", "paladin-job-23", [placed("a", "item-str", 0)])]).gcds[0];
assert(castPlan.weaves[0].time === 1.5 && weaveRange(castPlan).max === 2.25, "manual weave respects cast and cutoff");
const double = run("paladin", [gcd("g", fastBlade, [placed("a", "item-str", 2), placed("b", "item-dex", 2.2)])]).gcds[0];
assert(double.weaves[0].time === 1.5 && double.weaves[1].time === 2.2 && !double.clip, "colliding imported offsets fit in order");
assert(weaveDrop(double, 1.9, lock, "a")?.offset === 1.5, "dragging the first weave respects the second");
assert(weaveDrop(double, 2.5, lock, "b")?.offset === 2.25 && !weaveDrop(double, 1, lock), "drag cutoff and two-ability cap");

const pet = run("scholar", [gcd("g", "scholar-job-01", [placed("e", "scholar-pet-embrace"), placed("p", "pet-command-place")])]).gcds[0];
assert(pet.pets.length === 2 && !pet.weaves.length && pet.span === 2.5, "pet actions use the independent track");
const legacy = normalizeProject({
  jobId: "ninja",
  entries: [gcd("g", nin.id, [placed("a", "ninja-job-09")])],
  prepulls: [{ ...placed("b", "ninja-job-10"), lead: 1.5 }],
})!;
assert(legacy.entries.map(e => e.id).join(",") === "b,g,a" && !legacy.prepulls.length, "migrate old mudra and prepull Ninjutsu");
assert(legacy.createdAt === null && legacy.updatedAt === null && !legacy.favorite, "an undated legacy project stays undated");
const dated = { ...legacy, createdAt: 1000, updatedAt: 2000, favorite: true };
const exported = JSON.parse(JSON.stringify(libraryFile([dated])));
const imported = mergeLibrary([], exported.timelines).library[0];
assert(imported.createdAt === 1000 && imported.updatedAt === 2000 && imported.favorite, "library export preserves dates and favorites");
const replaced = mergeLibrary([dated], [{ id: dated.id, title: "旧文件", jobId: dated.jobId, entries: [] }]).library[0];
assert(replaced.title === "旧文件" && replaced.createdAt === dated.createdAt && replaced.favorite, "reimporting old content keeps known library metadata");
console.log("timing ok", {
  prepull: plan.gcds[0].time,
  slots: plan.gcds[0].slots,
  next: plan.gcds[1].time,
  clip: plan.gcds[1].clip,
});


