import { count, eq, and, gt } from "drizzle-orm";
import { db, schema } from "@/db";
import { getViewer } from "@/lib/auth";
import { redirect } from "next/navigation";
import { AdminPage, Panel, Field, Badge, ROLE_LABEL, fmtWat } from "@/components/admin/ui";
import { ActionForm } from "@/components/admin/ActionForm";
import { cancelTwoFactorSetup, changePassword, disableTwoFactor, newRecoveryCodesAction, signOutOthers, startTwoFactor, updateProfile } from "./actions";
import QRCode from "qrcode";
import { TwoFactorConfirm } from "./TwoFactorConfirm";
import { safeNext } from "@/lib/totp";
import { decrypt } from "@/lib/crypto";
import { otpauthUrl } from "@/lib/totp";
import { getSettings } from "@/lib/settings";
import { needs2fa } from "@/lib/permissions";
import { logout } from "@/app/login/actions";
import { LogOut } from "lucide-react";
import { Appearance } from "./Appearance";

export const dynamic = "force-dynamic";
export const metadata = { title: "My account" };

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ force?: string; next?: string }> }) {
  const v = await getViewer();
  if (!v) redirect("/login?next=/account");
  const { force, next } = await searchParams;
  const u = v.user;
  const [{ n: sessions }] = await db.select({ n: count() }).from(schema.sessions).where(and(eq(schema.sessions.userId, u.id), gt(schema.sessions.expiresAt, new Date())));
  const mustChange = u.mustChangePassword;
  const required = (await getSettings()).require2fa && needs2fa(v);
  return (
    <AdminPage v={v} active="/account" title="My account" actions={
      <form id="sign-out" data-k="Sign out" action={logout}><button className="btn btn-ghost btn-sm" data-testid="sign-out"><LogOut className="h-4 w-4" />Sign out</button></form>
    } subtitle={<>@{u.username} · {v.isSuperAdmin ? "Super admin" : v.memberships.map((m) => `${ROLE_LABEL[m.role]} at ${m.tenantName}`).join(" · ") || "No roles"}</>}>
      {force === "2fa" && !u.totpEnabledAt && !mustChange && (
        <div className="rounded-xl bg-amber/15 p-4 text-sm text-amber ring-1 ring-amber/30">Two-step sign-in is required for your role. Set it up below to continue.</div>
      )}
      {(mustChange || force === "password") && (
        <div className="rounded-xl bg-amber/15 p-4 text-sm text-amber ring-1 ring-amber/30">You are using a temporary password. Choose your own password to continue.</div>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Change password" hint="At least 10 characters. Other devices are signed out.">
          <ActionForm action={changePassword} resetOnOk className="grid gap-3">
            <input type="hidden" name="dest" value={next ?? ""} />
            <Field label={mustChange ? "Temporary password" : "Current password"}><input name="current" type="password" autoComplete="current-password" required className="dark-field" /></Field>
            <Field label="New password"><input name="next" type="password" autoComplete="new-password" minLength={10} required className="dark-field" /></Field>
            <Field label="New password again"><input name="again" type="password" autoComplete="new-password" minLength={10} required className="dark-field" /></Field>
            <div><button className="btn btn-mint btn-sm">Change password</button></div>
          </ActionForm>
          <p className="mt-3 text-xs text-snow/40">Last changed {fmtWat(u.passwordChangedAt)}{u.passwordChangedAt ? " WAT" : ""}.</p>
        </Panel>
        {!mustChange && (
          <Panel title="Profile">
            <ActionForm action={updateProfile} className="grid gap-3">
              <Field label="Full name"><input name="displayName" defaultValue={u.displayName} required className="dark-field" /></Field>
              <Field label="Phone (for duty alerts)"><input name="phone" defaultValue={u.phone ?? ""} className="dark-field" /></Field>
              <div><button className="btn btn-mint btn-sm">Save</button></div>
            </ActionForm>
          </Panel>
        )}
        {!mustChange && (
          <Panel title="Devices" hint={`${sessions} active session${sessions === 1 ? "" : "s"}, including this one`}>
            <ActionForm action={signOutOthers} className="flex items-center gap-3"><button className="btn btn-ghost btn-sm">Sign out other devices</button><span className="text-xs text-snow/45">Sessions last 12 hours.</span></ActionForm>
            <p className="mt-3 text-xs text-snow/45">Last sign-in {fmtWat(u.lastLoginAt)} WAT. {u.status !== "active" && <Badge tone="bad">{u.status}</Badge>}</p>
          </Panel>
        )}
        {!mustChange && (
          <Panel title="Appearance" hint="The map style also sets the site theme: Night is dark, Day and OSM are light.">
            <Appearance />
          </Panel>
        )}
        {!mustChange && <TwoFactorPanel u={u} account={u.username} required={required} force={force === "2fa"} next={safeNext(next, "") || null} />}
      </div>
    </AdminPage>
  );
}

/** Two-step sign-in: off → scan QR and confirm → on (recovery codes, turn off). */
async function TwoFactorPanel({ u, account, required, force, next }: { u: typeof schema.users.$inferSelect; account: string; required: boolean; force: boolean; next: string | null }) {
  const pending = u.totpPendingEnc ? decrypt(u.totpPendingEnc) : null;
  const qr = pending ? await QRCode.toDataURL(otpauthUrl(pending, account), { margin: 1, width: 200, color: { dark: "#0B1426", light: "#FFFFFF" } }) : null;
  return (
    <Panel title="Two-step sign-in" className={force ? "ring-2 ring-amber/60" : ""} right={u.totpEnabledAt ? <Badge tone="ok">On</Badge> : <Badge tone={required ? "warn" : "mute"}>{required ? "Required" : "Off"}</Badge>}
      hint={u.totpEnabledAt ? `On since ${fmtWat(u.totpEnabledAt)} WAT. ${u.totpRecovery?.length ?? 0} recovery codes left.` : "After your password, enter a 6-digit code from an authenticator app (Google Authenticator, Microsoft Authenticator, Authy)."}>
      {force && !u.totpEnabledAt && <p className="mb-3 rounded-lg bg-amber/15 px-3 py-2 text-sm text-amber">Your role needs two-step sign-in. Set it up to continue.</p>}
      {u.totpEnabledAt ? (
        <div className="space-y-4">
          <ActionForm action={newRecoveryCodesAction} className="flex flex-wrap items-end gap-2">
            <Field label="Current code" className="w-36"><input name="code" inputMode="numeric" autoComplete="one-time-code" required className="dark-field" /></Field>
            <button className="btn btn-ghost btn-sm">New recovery codes</button>
          </ActionForm>
          {!required && (
            <details className="sc-row"><summary className="cursor-pointer text-sm text-snow/60">Turn off two-step sign-in</summary>
              <ActionForm action={disableTwoFactor} confirm="Turn off two-step sign-in?" className="mt-3 grid gap-2 sm:grid-cols-3">
                <Field label="Password"><input name="password" type="password" autoComplete="current-password" required className="dark-field" /></Field>
                <Field label="Code or recovery code"><input name="code" required className="dark-field" /></Field>
                <div className="flex items-end"><button className="btn btn-ghost btn-sm !text-alert">Turn off</button></div>
              </ActionForm>
            </details>
          )}
        </div>
      ) : pending ? (
        <div className="grid gap-4 sm:grid-cols-[200px_1fr]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr!} alt="QR code for your authenticator app" width={200} height={200} className="rounded-lg" />
          <div className="space-y-3">
            <p className="text-sm text-snow/70">1. In your authenticator app, add an account and scan this code.</p>
            <p className="text-xs text-snow/50">Cannot scan? Enter this key: <code className="select-all break-all rounded bg-fg/5 px-1.5 py-0.5 font-mono text-snow">{pending.match(/.{1,4}/g)!.join(" ")}</code></p>
            <p className="text-sm text-snow/70">2. Enter the 6-digit code it shows.</p>
            <TwoFactorConfirm next={force ? next : null} />
            <ActionForm action={cancelTwoFactorSetup} compact><button className="text-xs text-snow/50 underline">Cancel set-up</button></ActionForm>
          </div>
        </div>
      ) : (
        <ActionForm action={startTwoFactor}><button className="btn btn-mint btn-sm">Set up two-step sign-in</button></ActionForm>
      )}
    </Panel>
  );
}
