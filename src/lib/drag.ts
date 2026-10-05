import { isGcd } from "./timing";
import type { Action } from "../types";

export const GCD_DRAG = "application/x-ffxiv-gcd";
export const ABILITY_DRAG = "application/x-ffxiv-ability";

export function setActionDrag(data: DataTransfer, action: Action) {
  data.setData(isGcd(action) ? GCD_DRAG : ABILITY_DRAG, action.id);
  data.effectAllowed = "copy";
}

export function readActionDrag(data: DataTransfer, action: Action | null) {
  const id = data.getData(GCD_DRAG) || data.getData(ABILITY_DRAG);
  return id || action?.id || "";
}

export function dragKind(data: DataTransfer, action: Action | null): "gcd" | "ability" | null {
  const types = Array.from(data.types);
  if (types.includes(GCD_DRAG)) return "gcd";
  if (types.includes(ABILITY_DRAG)) return "ability";
  if (!action) return null;
  return isGcd(action) ? "gcd" : "ability";
}
