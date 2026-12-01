import { randomInt } from "crypto";
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function tripCode() { let s = "SC-"; for (let i = 0; i < 5; i++) s += ALPHA[randomInt(0, ALPHA.length)]; return s; }
