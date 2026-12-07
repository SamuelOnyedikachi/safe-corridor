import Link from "next/link";
import type { Viewer } from "@/lib/auth";
import { navFor } from "@/lib/nav";
import { canSeeDashboard } from "@/lib/permissions";
import { canUseMessages } from "@/lib/messages";
import { Logo } from "./Logo";
import { StaffNav } from "./nav/StaffNav";
import { MessagesButton } from "./messages/MessagesButton";
import { AccountMenu, LoginNotice } from "./AccountMenu";

export { navFor } from "@/lib/nav";

/**
 * Staff top bar, fixed to the top of the window (sticky) so it never scrolls away. Site name, then up to five groups of related
 * pages (a single visible item is a plain link; icons only between lg and xl so nothing is cut off).
 * Top right: messages (with a live unread badge) and the account menu (switch, add, sign out).
 * `dark` is kept for old call sites; the bar follows the site theme (which follows the map style).
 */
export function StaffHeader({ v, active }: { v: Viewer; active?: string; dark?: boolean }) {
  const { groups } = navFor(v);
  return (
    <>
    <LoginNotice />
    <header className="sc-header sticky top-0 z-40 flex h-14 shrink-0 items-center gap-2 border-b border-fg/5 bg-night/95 px-3 text-snow backdrop-blur sm:gap-3 sm:px-4" data-testid="staff-header">
      <Link href={canSeeDashboard(v) ? "/dashboard" : "/control"} className="shrink-0" aria-label="Safe Corridor home"><Logo light className="text-[15px]" compactOnMobile /></Link>
      <StaffNav groups={groups} active={active} />
      <div className="ml-auto flex shrink-0 items-center gap-1.5 text-xs sm:gap-2">
        <MessagesButton enabled={canUseMessages(v)} />
        <AccountMenu variant="staff" addNext={active ?? "/account"} />
      </div>
    </header>
    </>
  );
}
