"use server";
import { revalidatePath } from "next/cache";
import { getActiveViewer } from "@/lib/guard";
import { clientIp } from "@/lib/auth";
import { decideMatch, deleteMyMovement, hideRide, setRideMode } from "@/lib/movement/server";
import { createLostReport, postLostMessage, reportLostAbuse, setLostStatus, shareDriverPhone } from "@/lib/lostItems";

type R = { ok?: true; error?: string; id?: string };
const me = async () => { const v = await getActiveViewer(); if (!v) throw new Error("Sign in first."); return v; };
const done = (r: { ok?: true; error?: string; id?: string }, path = "/rides"): R => { if (!r.error) revalidatePath(path); return r; };

export async function confirmRide(id: string, yes: boolean): Promise<R> { const v = await me(); return done(await decideMatch(v.user.id, id, yes)); }
export async function changeRideMode(id: string, mode: "driving" | "passenger" | "ride"): Promise<R> {
  if (!["driving", "passenger", "ride"].includes(mode)) return { error: "Unknown mode." };
  const v = await me(); return done(await setRideMode(v.user.id, id, mode));
}
export async function hideMyRide(id: string): Promise<R> { const v = await me(); return done(await hideRide(v.user.id, id)); }
export async function deleteMyRides(): Promise<R> { const v = await me(); await deleteMyMovement(v.user.id, await clientIp()); return done({ ok: true }); }

export async function reportLostItem(segmentId: string, item: string, details: string, photoId: string | null): Promise<R> {
  const v = await me();
  const r = await createLostReport(v.user.id, segmentId, { item, details, photoId }, await clientIp());
  return "error" in r ? { error: r.error } : done({ ok: true, id: r.id });
}

export async function sendLostMessage(id: string, body: string): Promise<R> { const v = await me(); return done(await postLostMessage(v, id, body), `/rides/lost/${id}`); }
export async function shareMyNumber(id: string): Promise<R> { const v = await me(); return done(await shareDriverPhone(v, id), `/rides/lost/${id}`); }
export async function markLost(id: string, status: "handover" | "returned" | "closed", note?: string): Promise<R> {
  if (!["handover", "returned", "closed"].includes(status)) return { error: "Unknown status." };
  const v = await me(); return done(await setLostStatus(v, id, status, note ?? null), `/rides/lost/${id}`);
}
export async function reportLostMisuse(id: string, reason: string): Promise<R> { const v = await me(); return done(await reportLostAbuse(v, id, reason), `/rides/lost/${id}`); }
