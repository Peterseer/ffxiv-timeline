import { actionsForJob } from "./actions";
import type { GcdEntry, WeaveEntry } from "../types";

function id() {
  return crypto.randomUUID();
}

function weave(actionId: string): WeaveEntry {
  return { id: id(), actionId, buffSeconds: null };
}

/** Dawntrail paladin opener laid out like the reference timeline. */
export function paladinOpener(): GcdEntry[] {
  const actions = actionsForJob("paladin");
  const find = (cn: string) => {
    const action = actions.find((item) => item.cn === cn);
    if (!action) throw new Error(`missing ${cn}`);
    return action.id;
  };
  const gcd = (
    cn: string,
    weaves: string[] = [],
    extra: Partial<GcdEntry> = {},
  ): GcdEntry => ({
    id: id(),
    actionId: find(cn),
    prepull: false,
    lead: null,
    instant: false,
    buffSeconds: null,
    weaves: weaves.map((name) => weave(name.startsWith("item-") ? name : find(name))),
    ...extra,
  });

  return [
    gcd("圣灵", [], { prepull: true, lead: 1.75 }),
    gcd("先锋剑"),
    gcd("暴乱剑", ["item-str"]),
    gcd("王权剑", ["绝对统治", "战逃反应"]),
    gcd("悔罪", ["厄运流转", "偿赎剑"]),
    gcd("信念之剑", ["调停"]),
    gcd("真理之剑", ["调停"]),
    gcd("英勇之剑"),
    gcd("沥血剑", ["荣耀之剑"]),
    gcd("赎罪剑"),
    gcd("祈告剑"),
    gcd("葬送剑"),
    gcd("圣灵", [], { instant: true }),
  ];
}
