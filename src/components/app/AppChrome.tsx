import "server-only";
import type { ReactNode } from "react";
import type { AppSlug } from "@/lib/apps";
import { AppShell } from "./AppShell";
import { AccountMenu, AccountSwitchPanel, LoginNotice } from "@/components/AccountMenu";

/**
 * Server wrapper around AppShell that attaches the account switcher and sign-in notice.
 * Client components must keep importing AppShell (or Banner, Card, …) — not this file.
 */
export function AppChrome(props: {
  slug: AppSlug; tab: string; title?: string; children: ReactNode; badge?: Partial<Record<string, number>>; extraTabs?: readonly (readonly [string, string])[];
  back?: { href: string; label: string }; right?: ReactNode;
}) {
  const addNext = `/app/${props.slug}`;
  return (
    <AppShell
      {...props}
      notice={<LoginNotice />}
      accountMenu={<AccountMenu variant="app" addNext={addNext} />}
      afterOffline={props.tab === "me" ? <AccountSwitchPanel addNext={addNext} /> : undefined}
    />
  );
}
