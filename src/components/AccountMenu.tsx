import "server-only";
import { listSwitcherAccounts, MAX_DEVICE_ACCOUNTS, roleAndOrg, type SwitcherAccount } from "@/lib/deviceSession";
import { getViewer } from "@/lib/auth";
import { peekLoginNotice } from "@/lib/loginNotice";
import { AccountSwitcher, type SwitcherRow } from "./AccountSwitcher";

export async function LoginNotice() {
  const text = await peekLoginNotice();
  if (!text) return null;
  return <p className="mx-auto max-w-5xl px-3 py-2 text-center text-sm text-snow/80" role="status">{text}.</p>;
}

function toRows(accounts: SwitcherAccount[]): SwitcherRow[] {
  return accounts.map((a) => ({
    userId: a.userId,
    displayName: a.displayName,
    portfolio: a.org ? `${a.roleLabel} · ${a.org}` : a.roleLabel,
    initials: a.initials,
    isActive: a.isActive,
    isSuperAdmin: a.isSuperAdmin,
  }));
}

const initialsOf = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "?";

/**
 * Accounts for the top-right menu. The signed-in person is always listed (and marked active), even when this browser has
 * no device-session row (older sign-ins), so the menu looks the same whether one or several accounts are signed in.
 */
async function menuAccounts(): Promise<SwitcherAccount[]> {
  const [accounts, v] = await Promise.all([listSwitcherAccounts(), getViewer()]);
  if (!v) return accounts;
  if (accounts.some((a) => a.userId === v.user.id)) return accounts.map((a) => ({ ...a, isActive: a.userId === v.user.id })).sort((a, b) => Number(b.isActive) - Number(a.isActive));
  const { roleLabel, org } = roleAndOrg({ isSuperAdmin: v.isSuperAdmin, displayName: v.user.displayName }, v.memberships.map((m) => ({ role: m.role, tenantName: m.tenantName })));
  const me: SwitcherAccount = { userId: v.user.id, displayName: v.user.displayName, username: (v.user as { username?: string }).username ?? "", roleLabel, org, isActive: true, isSuperAdmin: v.isSuperAdmin, initials: initialsOf(v.user.displayName) };
  return [me, ...accounts.map((a) => ({ ...a, isActive: false }))];
}

/** Top-right account menu. `map` is the glass style used over full-screen maps. */
export async function AccountMenu({ variant = "staff", addNext = "/account" }: { variant?: "staff" | "app" | "map"; addNext?: string }) {
  const accounts = await menuAccounts();
  if (!accounts.length) return null;
  return (
    <AccountSwitcher
      variant={variant}
      addNext={addNext}
      accounts={toRows(accounts)}
      atCap={accounts.length >= MAX_DEVICE_ACCOUNTS}
      maxAccounts={MAX_DEVICE_ACCOUNTS}
    />
  );
}

export async function AccountSwitchPanel({ addNext = "/app" }: { addNext?: string }) {
  const accounts = await listSwitcherAccounts();
  if (accounts.length < 2) return null;
  return (
    <section data-testid="account-switch-panel">
      <AccountSwitcher
        variant="panel"
        addNext={addNext}
        accounts={toRows(accounts)}
        atCap={accounts.length >= MAX_DEVICE_ACCOUNTS}
        maxAccounts={MAX_DEVICE_ACCOUNTS}
      />
    </section>
  );
}
