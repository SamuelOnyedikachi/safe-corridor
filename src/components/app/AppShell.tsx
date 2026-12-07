import Link from "next/link";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { APPS, type AppSlug } from "@/lib/apps";
import { NavIcon, type IconTint } from "@/components/nav/Icon";
import { OfflineBanner, ThemeToggle } from "./AppClient";

export function appMetadata(slug: AppSlug, title?: string): Metadata {
  const a = APPS[slug];
  return {
    title: title ? `${title} · ${a.short}` : { absolute: a.name },
    manifest: `/app/${slug}/manifest.webmanifest`,
    icons: { icon: `/icons/apps/${slug}.svg`, apple: `/icons/apps/${slug}-192.png` },
    appleWebApp: { capable: true, title: a.short, statusBarStyle: "black-translucent" },
  };
}

/** Tab icons (the same lucide set as the main platform). */
const TAB_ICON: Record<string, string> = {
  trip: "Navigation", messages: "MessageSquare", me: "UserRound", trips: "ClipboardList", scan: "ScanLine", tickets: "Ticket", book: "CalendarPlus",
  help: "Info", sos: "Siren", alerts: "Bell", manifests: "ClipboardList", arrivals: "BusFront", drive: "CarFront", jobs: "Ambulance",
};

/**
 * Mobile app frame: a sticky glass top bar (app tile, app name, page title, day/night switch), the page, and a bottom tab
 * bar. Phone first; on a tablet the column widens. Registers the app's own service worker (scope /app/<slug>).
 */
export function AppShell({ slug, tab, title, children, badge, extraTabs = [], back, right, notice, accountMenu, afterOffline }: {
  slug: AppSlug; tab: string; title?: string; children: ReactNode; badge?: Partial<Record<string, number>>; extraTabs?: readonly (readonly [string, string])[];
  /** A back link shown before the title (detail pages). */ back?: { href: string; label: string }; right?: ReactNode;
  /** Server-only slots: pass these from a server wrapper, never import server modules here (this file is also imported by client components). */
  notice?: ReactNode; accountMenu?: ReactNode; afterOffline?: ReactNode;
}) {
  const base = APPS[slug];
  // Optional tabs (e.g. the AI "Help" tab) go before "Me", and only when the page turns them on.
  const tabs = extraTabs.length ? [...base.tabs.filter(([k]) => k !== "me"), ...extraTabs, ...base.tabs.filter(([k]) => k === "me")] : base.tabs;
  return (
    <div className="sc-app sc-app-bg mx-auto flex min-h-[100dvh] max-w-md flex-col text-snow md:max-w-2xl" data-app={slug}>
      <header className="sc-glass sc-tabbar sticky top-0 z-20 border-b border-fg/[0.06] !shadow-none" style={{ paddingTop: "env(safe-area-inset-top)" }} data-testid="app-header">
        <div className="flex h-14 items-center gap-2 px-3 min-[380px]:gap-3 min-[380px]:px-4">
          {back ? (
            <Link href={back.href} aria-label={back.label} className="-ml-1.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl text-snow/70 hover:bg-fg/8 hover:text-snow" data-testid="app-back">
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M15 18l-6-6 6-6" /></svg>
            </Link>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/icons/apps/${slug}-192.png`} alt="" className="h-8 w-8 shrink-0 rounded-[10px] ring-1 ring-fg/10" />
          )}
          <div className="min-w-0 flex-1 leading-tight">
            <p className="text-[10.5px] font-semibold uppercase tracking-[.08em] text-snow/45">{base.short}</p>
            <h1 className="truncate text-[15px] font-semibold">{title ?? base.name}</h1>
          </div>
          {right}
          {accountMenu}
          <ThemeToggle />
        </div>
      </header>
      <main className="flex-1 space-y-3 px-4 pb-28 pt-4">
        {notice}
        <OfflineBanner />
        {afterOffline}
        {children}
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-md md:max-w-2xl" aria-label="App">
        <div className="sc-glass sc-tabbar grid border-t border-fg/[0.08] !shadow-[0_-8px_24px_-16px_rgba(0,0,0,.5)]" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))`, paddingBottom: "env(safe-area-inset-bottom)" }}>
          {tabs.map(([k, label]) => {
            const on = k === tab;
            const n = badge?.[k] ?? 0;
            return (
              <Link key={k} href={`/app/${slug}?tab=${k}`} className={`sc-tab relative flex min-h-[3.75rem] min-w-0 flex-col items-center justify-center gap-1 pb-2 pt-1.5 text-[11px] font-medium transition ${on ? "text-snow" : "text-snow/55 hover:text-snow/80"}`} aria-current={on ? "page" : undefined} data-testid={`app-tab-${k}`}>
                <span className="sc-tab-ico relative"><TabGlyph name={TAB_ICON[k] ?? "UserRound"} />
                  {n > 0 && <span className="sc-badge absolute -top-1 right-2 min-w-[18px] rounded-full bg-alert px-1 text-center text-[10px] font-semibold leading-[18px] text-white ring-2 ring-[var(--color-night)]">{n > 9 ? "9+" : n}</span>}
                </span>
                <span className="block max-w-full px-0.5 text-center text-[10px] leading-[1.15] [overflow-wrap:anywhere] min-[380px]:text-[11px]">{label}</span>
              </Link>
            );
          })}
        </div>
      </nav>
      <script dangerouslySetInnerHTML={{ __html: `if('serviceWorker' in navigator){navigator.serviceWorker.register('/app/${slug}/sw.js',{scope:'/app/${slug}'}).catch(()=>{})}` }} />
    </div>
  );
}
/** A bare glyph (no tile) for the tab bar; the active tab gets its pill from .sc-tab-ico. */
function TabGlyph({ name }: { name: string }) {
  return <NavIcon name={name} className="!h-auto !w-auto !bg-transparent [&_svg]:!h-5 [&_svg]:!w-5" />;
}

/** Card, optionally with a header: icon tile, title, a short hint and a right-hand slot (same anatomy as the platform's CardHeader). */
export function Card({ children, className = "", icon, title, hint, right, tint, flush, testId }: {
  children?: ReactNode; className?: string; icon?: string; title?: ReactNode; hint?: ReactNode; right?: ReactNode; tint?: IconTint; flush?: boolean; testId?: string;
}) {
  return (
    <section className={`card ${flush ? "overflow-hidden" : "p-4"} ${className}`} data-testid={testId}>
      {(title || right) && (
        <div className={`flex items-center gap-2.5 ${flush ? "px-4 pt-4" : ""} ${children ? "mb-3" : ""}`}>
          {icon && <NavIcon name={icon} size="sm" tint={tint} />}
          {title && <h2 className="min-w-0 truncate text-sm font-semibold">{title}</h2>}
          {hint && <span className="truncate text-xs text-snow/45">{hint}</span>}
          {right && <div className="ml-auto shrink-0">{right}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** Empty state: a quiet icon tile, one line, and an optional action. */
export function Empty({ children, icon = "Inbox", title, action }: { children?: ReactNode; icon?: string; title?: string; action?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center px-6 py-9 text-center" data-testid="app-empty">
      <NavIcon name={icon} size="lg" className="text-snow/60" />
      {title && <p className="mt-3 font-semibold">{title}</p>}
      {children && <p className={`${title ? "mt-1" : "mt-3"} max-w-[30ch] text-sm text-snow/55`}>{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export type Tone = "ok" | "warn" | "alert" | "info" | "mute" | "violet";
const BADGE: Record<Tone, string> = {
  ok: "bg-mint/15 text-mint ring-mint/25", warn: "bg-amber/15 text-amber ring-amber/30", alert: "bg-alert/15 text-alert ring-alert/30",
  info: "bg-sky/15 text-sky ring-sky/25", mute: "bg-fg/8 text-snow/70 ring-fg/10", violet: "bg-violet/15 text-violet ring-violet/25",
};
/** Status badge: a small rounded label with an optional live dot. */
export function Badge({ tone = "mute", children, dot, className = "" }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none ring-1 ${BADGE[tone]} ${className}`}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />}{children}
    </span>
  );
}
/** Trip status → badge tone and label. */
export function tripTone(status: string): { tone: Tone; label: string } {
  const m: Record<string, { tone: Tone; label: string }> = {
    scheduled: { tone: "mute", label: "Scheduled" }, boarding: { tone: "info", label: "Boarding" }, departed: { tone: "ok", label: "On the road" },
    arrived: { tone: "mute", label: "Arrived" }, cancelled: { tone: "alert", label: "Cancelled" }, overdue: { tone: "warn", label: "Overdue" },
  };
  return m[status] ?? { tone: "mute", label: status.replace(/_/g, " ") };
}

const BANNER: Record<"alert" | "warn" | "info" | "ok", { box: string; tint: IconTint; text: string }> = {
  alert: { box: "bg-alert/12 ring-alert/35", tint: "alert", text: "text-alert" },
  warn: { box: "bg-amber/10 ring-amber/35", tint: "amber", text: "text-amber" },
  info: { box: "bg-sky/10 ring-sky/30", tint: "sky", text: "text-sky" },
  ok: { box: "bg-mint/10 ring-mint/30", tint: "mint", text: "text-mint" },
};
/** Banner: tinted icon tile, a title, the message and an optional action row. Used for warnings, notices and confirmations. */
export function Banner({ tone = "info", icon, title, children, action, role, testId }: { tone?: keyof typeof BANNER; icon?: string; title?: ReactNode; children?: ReactNode; action?: ReactNode; role?: "alert" | "status"; testId?: string }) {
  const b = BANNER[tone];
  return (
    <div role={role} data-testid={testId} className={`rounded-2xl p-3.5 ring-1 ${b.box}`}>
      <div className="flex gap-3">
        <NavIcon name={icon ?? (tone === "alert" ? "TriangleAlert" : tone === "warn" ? "CircleAlert" : tone === "ok" ? "CircleCheck" : "Info")} tint={b.tint} />
        <div className="min-w-0 flex-1">
          {title && <p className={`text-[13px] font-semibold leading-snug ${b.text}`}>{title}</p>}
          {children && <div className={`text-sm leading-snug text-snow/80 ${title ? "mt-0.5" : "pt-1"}`}>{children}</div>}
        </div>
      </div>
      {action && <div className="mt-3 flex flex-wrap items-center gap-2 pl-[2.5rem]">{action}</div>}
    </div>
  );
}

/** A tappable list card (link) with a chevron. */
export function RowLink({ href, children, testId, className = "" }: { href: string; children: ReactNode; testId?: string; className?: string }) {
  return (
    <Link href={href} className={`card sc-lift group flex items-center gap-3 p-4 ${className}`} data-testid={testId}>
      <div className="min-w-0 flex-1">{children}</div>
      <NavIcon name="ChevronRight" size="sm" className="!bg-transparent text-snow/35 transition group-hover:translate-x-0.5 group-hover:text-snow/70" />
    </Link>
  );
}

/** "Origin → destination" with a quiet arrow, wrapping cleanly on narrow screens. */
export function RouteLine({ from, to, className = "" }: { from: ReactNode; to: ReactNode; className?: string }) {
  return <p className={`flex min-w-0 flex-wrap items-center gap-x-1.5 ${className}`}><span className="min-w-0">{from}</span><span className="text-snow/35" aria-hidden>→</span><span className="min-w-0">{to}</span></p>;
}

/** Small uppercase section label between groups of cards. */
export function SectionLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return <div className="flex items-center gap-2 px-1 pt-2"><p className="text-[11px] font-semibold uppercase tracking-[.08em] text-snow/45">{children}</p>{right && <div className="ml-auto">{right}</div>}</div>;
}

/** Me tab: initials avatar, name and organisations, then the settings list and sign out. */
export function ProfileCard({ name, detail, slug }: { name: string; detail?: ReactNode; slug: AppSlug }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "SC";
  return (
    <section className="card flex items-center gap-4 p-4" data-testid="app-profile">
      <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl text-lg font-semibold text-white" style={{ background: `linear-gradient(135deg, ${APPS[slug].color}, color-mix(in oklab, ${APPS[slug].color} 55%, #0B1426))` }} aria-hidden>{initials}</span>
      <div className="min-w-0"><p className="truncate text-lg font-semibold leading-tight">{name}</p>{detail && <div className="mt-0.5 text-sm text-snow/55">{detail}</div>}</div>
    </section>
  );
}
/** Grouped settings rows (a card with dividers). */
export function SettingsList({ children }: { children: ReactNode }) {
  return <section className="card divide-y divide-fg/[0.07] overflow-hidden">{children}</section>;
}
export function SettingsRow({ icon, title, detail, right, href }: { icon: string; title: ReactNode; detail?: ReactNode; right?: ReactNode; href?: string }) {
  const body = (<><NavIcon name={icon} /><span className="min-w-0 flex-1"><span className="block text-sm font-medium">{title}</span>{detail && <span className="block text-xs text-snow/50">{detail}</span>}</span>{right ?? (href ? <NavIcon name="ChevronRight" size="sm" className="!bg-transparent text-snow/35" /> : null)}</>);
  return href ? <Link href={href} className="flex items-center gap-3 px-4 py-3.5 hover:bg-fg/[0.03]">{body}</Link> : <div className="flex items-center gap-3 px-4 py-3.5">{body}</div>;
}
export { ThemeToggle };
/** Sign-out button for the Me tab (inside the app's sign-out form). */
export function SignOutButton() {
  return <button className="btn btn-soft w-full text-alert"><NavIcon name="LogOut" size="sm" className="!bg-transparent" />Sign out</button>;
}
/** Emergency numbers, shown quietly at the end of safety screens. */
export function EmergencyLine({ extra }: { extra?: ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl px-1 py-1 text-sm text-snow/60" data-testid="app-emergency">
      <NavIcon name="PhoneCall" size="sm" />
      <span>Emergency <a href="tel:112" className="font-semibold text-snow">112</a> · FRSC <a href="tel:122" className="font-semibold text-snow">122</a>{extra}</span>
    </div>
  );
}
