import "server-only";
import { listSwitcherAccounts, MAX_DEVICE_ACCOUNTS, type SwitcherAccount } from "@/lib/deviceSession";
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

export async function AccountMenu({ variant = "staff", addNext = "/account" }: { variant?: "staff" | "app"; addNext?: string }) {
  const accounts = await listSwitcherAccounts();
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
