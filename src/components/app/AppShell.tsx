import Link from "next/link";
import type { Metadata } from "next";
import { APPS, type AppSlug } from "@/lib/apps";

export function appMetadata(slug: AppSlug, title?: string): Metadata {
  const a = APPS[slug];
  return {
    title: title ? `${title} · ${a.short}` : { absolute: a.name },
    manifest: `/app/${slug}/manifest.webmanifest`,
    icons: { icon: `/icons/apps/${slug}.svg`, apple: `/icons/apps/${slug}-192.png` },
    appleWebApp: { capable: true, title: a.short, statusBarStyle: "black-translucent" },
  };
}

const ICON: Record<string, string> = {
  trip: "M4 17l5-5 4 4 7-7M14 9h6v6", messages: "M4 5h16v11H8l-4 4z", me: "M12 12a4 4 0 100-8 4 4 0 000 8zm-7 9a7 7 0 0114 0",
  trips: "M4 6h16M4 12h16M4 18h10", scan: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M7 12h10", tickets: "M4 7h16v4a2 2 0 000 4v4H4v-4a2 2 0 000-4z",
  book: "M12 5v14M5 12h14", help: "M12 21a9 9 0 100-18 9 9 0 000 18zM9.5 9a2.5 2.5 0 015 .5c0 1.5-2.5 2-2.5 3.5M12 17v.5", sos: "M12 3l9 16H3zM12 10v4M12 17v.5", alerts: "M12 3a6 6 0 016 6v4l2 3H4l2-3V9a6 6 0 016-6zM10 19a2 2 0 004 0", arrivals: "M4 12h13M13 6l6 6-6 6",
  drive: "M5 16l1.5-5h11l1.5 5M4 16h16v3H4zM7 19v1.5M17 19v1.5M8 6h8", jobs: "M12 4v6M9 7h6M4 13h16v6H4zM8 19v1M16 19v1",
};

/** Mobile app frame: top bar, scrollable content, bottom tab bar. Registers the app's own service worker (scope /app/<slug>). */
export function AppShell({ slug, tab, title, children, badge, extraTabs = [] }: { slug: AppSlug; tab: string; title?: string; children: React.ReactNode; badge?: Partial<Record<string, number>>; extraTabs?: readonly (readonly [string, string])[] }) {
  const base = APPS[slug];
  // Optional tabs (e.g. the AI "Help" tab) go before "Me", and only when the page turns them on.
  const tabs = extraTabs.length ? [...base.tabs.filter(([k]) => k !== "me"), ...extraTabs, ...base.tabs.filter(([k]) => k === "me")] : base.tabs;
  const a = { ...base, tabs };
  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-md flex-col bg-night text-snow" data-app={slug}>
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-fg/5 bg-night/95 px-4 py-3 backdrop-blur" style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/icons/apps/${slug}-192.png`} alt="" className="h-7 w-7 rounded-lg" />
        <div className="min-w-0 leading-tight"><p className="text-[11px] uppercase tracking-wider text-snow/45">{a.short}</p><h1 className="truncate text-base font-semibold">{title ?? a.name}</h1></div>
      </header>
      <main className="flex-1 space-y-3 p-4 pb-28">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 z-30 mx-auto grid max-w-md border-t border-fg/10 bg-panel/95 backdrop-blur" style={{ gridTemplateColumns: `repeat(${a.tabs.length}, 1fr)`, paddingBottom: "env(safe-area-inset-bottom)" }} aria-label="App">
        {a.tabs.map(([k, label]) => {
          const on = k === tab;
          return (
            <Link key={k} href={`/app/${slug}?tab=${k}`} className={`relative flex flex-col items-center gap-0.5 py-2.5 text-[11px] font-medium ${on ? "" : "text-snow/50"}`} style={on ? { color: a.color } : undefined} aria-current={on ? "page" : undefined}>
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={ICON[k] ?? ICON.me} /></svg>
              {label}
              {!!badge?.[k] && <span className="absolute right-[28%] top-1.5 min-w-4 rounded-full bg-alert px-1 text-[10px] leading-4 text-white">{badge[k]}</span>}
            </Link>
          );
        })}
      </nav>
      <script dangerouslySetInnerHTML={{ __html: `if('serviceWorker' in navigator){navigator.serviceWorker.register('/app/${slug}/sw.js',{scope:'/app/${slug}'}).catch(()=>{})}` }} />
    </div>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl bg-fg/[0.04] p-4 ring-1 ring-fg/10 ${className}`}>{children}</section>;
}
export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl bg-fg/[0.03] p-6 text-center text-sm text-snow/50 ring-1 ring-fg/5">{children}</p>;
}
