"use server";
import { getActiveViewer } from "@/lib/guard";
import { clientIp } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { adminRevokeAccount, adminRevokeDevice } from "@/lib/deviceSession";
import type { ActionResult } from "@/components/admin/ActionForm";
import { revalidatePath } from "next/cache";

export async function revokeDevice(deviceId: string, _: ActionResult): Promise<ActionResult> {
  const v = await getActiveViewer();
  if (!v?.isSuperAdmin) return { error: "Only the super admin can do that." };
  if (!/^[0-9a-f-]{36}$/.test(deviceId)) return { error: "Device not found." };
  await adminRevokeDevice(deviceId);
  await audit(v.user.id, "device_revoke", "device_session", deviceId, "revoked whole device", await clientIp());
  revalidatePath("/admin/devices");
  return { ok: "That device is signed out." };
}

export async function revokeDeviceAccount(deviceId: string, userId: string, _: ActionResult): Promise<ActionResult> {
  const v = await getActiveViewer();
  if (!v?.isSuperAdmin) return { error: "Only the super admin can do that." };
  if (!/^[0-9a-f-]{36}$/.test(deviceId) || !/^[0-9a-f-]{36}$/.test(userId)) return { error: "Account not found." };
  await adminRevokeAccount(deviceId, userId);
  await audit(v.user.id, "device_account_revoke", "device_session", deviceId, `revoked user ${userId}`, await clientIp());
  revalidatePath("/admin/devices");
  return { ok: "That account is signed out of the device." };
}
