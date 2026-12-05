"use server";
import { revalidatePath } from "next/cache";
import { getActiveViewer } from "@/lib/guard";
import { clientIp } from "@/lib/auth";
import { closeCashDesk, recordBalancePayment } from "@/lib/cashDesk";
import { addTripNote, isNoteKind, noteAuthorLabel } from "@/lib/tripNotes";
import { issueJoinCredentials, rotateJoinPin } from "@/lib/walkon";

export async function doCashClose(tripId: string, _: { error?: string; ok?: string }, fd: FormData) {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in again." };
  const naira = Number(String(fd.get("naira") ?? "").replace(/,/g, ""));
  if (!Number.isFinite(naira) || naira < 0) return { error: "Enter the cash counted, in naira." };
  const r = await closeCashDesk(v, tripId, Math.round(naira * 100), String(fd.get("notes") ?? ""), await clientIp());
  revalidatePath(`/park/trips/${tripId}`);
  if ("error" in r) return { error: r.error };
  const vN = r.variance / 100;
  return { ok: `Desk closed. Variance N${vN.toLocaleString("en-NG")}.` };
}

export async function doBalance(passengerId: string, tripId: string, _: { error?: string; ok?: string }, fd: FormData) {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in again." };
  const naira = Number(String(fd.get("naira") ?? "").replace(/,/g, ""));
  const method = String(fd.get("method") ?? "cash") === "pos" ? "pos" as const : "cash" as const;
  const r = await recordBalancePayment(v, passengerId, Math.round(naira * 100), method, await clientIp());
  revalidatePath(`/park/trips/${tripId}`);
  return "error" in r ? { error: r.error } : { ok: r.ok };
}

export async function doTripNote(tripId: string, _: { error?: string; ok?: string }, fd: FormData) {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in again." };
  const kind = String(fd.get("kind") ?? "note");
  if (!isNoteKind(kind)) return { error: "Pick a note type." };
  const r = await addTripNote(tripId, String(fd.get("body") ?? ""), kind, { userId: v.user.id, label: noteAuthorLabel(v) }, await clientIp());
  revalidatePath(`/park/trips/${tripId}`);
  revalidatePath(`/app/driver`);
  return "error" in r ? { error: r.error } : { ok: "Update posted. Family will see it on the safety link." };
}

export async function doJoinCodes(tripId: string, rotate: boolean) {
  const v = await getActiveViewer();
  if (!v) return { error: "Sign in again." };
  const r = rotate ? await rotateJoinPin(tripId) : await issueJoinCredentials(tripId);
  revalidatePath(`/park/trips/${tripId}`);
  return r;
}
