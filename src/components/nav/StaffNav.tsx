"use client";
import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKey } from "react";
import Link from "next/link";
import { ChevronDown, Menu, X } from "lucide-react";
import type { NavGroup, NavItem } from "@/lib/nav";
import { navItemIsActive } from "@/lib/nav";
import { NavIcon } from "./Icon";

const linkCls = (on: boolean) =>
  `group flex items-center gap-1.5 rounded-xl py-1 pl-1 pr-2 font-medium whitespace-nowrap transition-colors sm:gap-2 sm:pr-3 ${on ? "text-mint" : "text-snow/70 hover:text-snow"}`;
const itemCls = (on: boolean) =>
  `flex items-center gap-2.5 rounded-xl px-2 py-1.5 text-sm transition-colors ${on ? "text-mint" : "text-snow/80 hover:text-snow"}`;

export function StaffNav({ groups, active }: { groups: NavGroup[]; active?: string }) {
  const hrefs = groups.flatMap((g) => g.items.map((i) => i.href));
  const isOn = (h: string) => navItemIsActive(active, h, hrefs);
  const groupOn = (g: NavGroup) => g.items.some((i) => isOn(i.href));

  const [open, setOpen] = useState<string | null>(null);
  const [mobile, setMobile] = useState(false);
  const desk = useRef<HTMLElement>(null);
  const drawer = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open && !mobile) return;
    const onDoc = (e: MouseEvent) => {
      const t = e.target as Node;
      if (open && desk.current && !desk.current.contains(t)) setOpen(null);
      if (mobile && drawer.current && !drawer.current.contains(t) && !(e.target as HTMLElement).closest("[data-nav-menu-btn]")) setMobile(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") { setOpen(null); setMobile(false); }
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open, mobile]);

  useEffect(() => { setOpen(null); setMobile(false); }, [active]);

  const onMenuKey = (g: NavGroup, e: ReactKey) => {
    const els = Array.from(document.querySelectorAll<HTMLElement>(`[data-nav-menu="${g.id}"] [role="menuitem"]`));
    const i = els.indexOf(e.target as HTMLElement);
    if (e.key === "ArrowDown") { e.preventDefault(); (els[i + 1] ?? els[0])?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); (els[i - 1] ?? els[els.length - 1])?.focus(); }
    else if (e.key === "Home") { e.preventDefault(); els[0]?.focus(); }
    else if (e.key === "End") { e.preventDefault(); els[els.length - 1]?.focus(); }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(null); (desk.current?.querySelector(`[data-nav-chevron="${g.id}"]`) as HTMLElement | null)?.focus(); }
  };

  const openMenu = (id: string, focusFirst = false) => {
    setOpen(id);
    if (focusFirst) queueMicrotask(() => (document.querySelector(`[data-nav-menu="${id}"] [role="menuitem"]`) as HTMLElement | null)?.focus());
  };

  return (
    <div className="sc-staff-nav relative ml-1 flex min-w-0 flex-1 items-center">
      <button
        type="button"
        data-nav-menu-btn
        className={`${linkCls(false)} lg:hidden`}
        aria-label={mobile ? "Close menu" : "Open menu"}
        aria-expanded={mobile}
        aria-controls={menuId}
        onClick={() => { setMobile((v) => !v); setOpen(null); }}
      >
        {mobile ? <X className="h-5 w-5" aria-hidden /> : <Menu className="h-5 w-5" aria-hidden />}
      </button>

      <nav ref={desk} className="hidden min-w-0 items-center gap-1 text-sm lg:flex" aria-label="Main">
        {groups.map((g) => g.items.length === 1 ? (
          <PageLink key={g.id} n={g.items[0]!} on={isOn(g.items[0]!.href)} compact />
        ) : (
          <div key={g.id} className="relative flex items-center">
            <Link
              href={g.href}
              title={g.label}
              aria-label={g.label}
              aria-current={groupOn(g) ? "page" : undefined}
              className={`${linkCls(groupOn(g))} pr-1 sm:pr-1.5 rounded-r-none`}
              data-nav={g.href}
              data-nav-group={g.id}
            >
              <NavIcon name={g.icon} active={groupOn(g)} size="sm" /><span className="hidden xl:inline">{g.label}</span>
            </Link>
            <button
              type="button"
              data-nav-chevron={g.id}
              className={`${linkCls(groupOn(g))} rounded-l-none pl-0.5 pr-1.5 sm:pr-2`}
              aria-label={`${g.label} menu`}
              aria-haspopup="menu"
              aria-expanded={open === g.id}
              aria-controls={open === g.id ? `${menuId}-${g.id}` : undefined}
              onClick={() => setOpen((cur) => cur === g.id ? null : g.id)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openMenu(g.id, true);
                }
              }}
            >
              <ChevronDown aria-hidden className={`h-3.5 w-3.5 opacity-60 transition-transform ${open === g.id ? "rotate-180" : ""}`} />
            </button>
            {open === g.id && (
              <div
                id={`${menuId}-${g.id}`}
                data-nav-menu={g.id}
                role="menu"
                aria-label={g.label}
                className="sc-pop absolute left-0 top-full z-50 mt-2 w-64 max-w-[calc(100vw-16px)] rounded-2xl border border-line bg-[var(--sc-surface-solid)] p-1.5 text-snow shadow-2xl"
                onKeyDown={(e) => onMenuKey(g, e)}
              >
                {g.items.map((n) => (
                  <Link key={n.href} href={n.href} role="menuitem" className={itemCls(isOn(n.href))} data-nav={n.href} onClick={() => setOpen(null)}>
                    <NavIcon name={n.icon} active={isOn(n.href)} size="sm" />{n.label}
                  </Link>
                ))}
              </div>
            )}
          </div>
        ))}
      </nav>

      {mobile && (
        <>
          <button type="button" className="fixed inset-0 top-14 z-40 bg-black/40 lg:hidden" aria-label="Close menu" onClick={() => setMobile(false)} />
          <div
            ref={drawer}
            id={menuId}
            role="dialog"
            aria-label="Main"
            className="sc-pop fixed inset-x-0 top-14 z-50 max-h-[min(80vh,32rem)] overflow-y-auto border-b border-line bg-[var(--sc-surface-solid)] p-2 text-snow shadow-2xl lg:hidden"
          >
            {groups.map((g) => g.items.length === 1 ? (
              <PageLink key={g.id} n={g.items[0]!} on={isOn(g.items[0]!.href)} className="w-full" onClick={() => setMobile(false)} />
            ) : (
              <details key={g.id} className="sc-menu" open={groupOn(g) || undefined}>
                <summary className={`${linkCls(groupOn(g))} cursor-pointer`}>
                  <NavIcon name={g.icon} active={groupOn(g)} size="sm" /><span>{g.label}</span>
                  <ChevronDown aria-hidden className="ml-auto h-3.5 w-3.5 opacity-60" />
                </summary>
                <div className="mb-1 ml-2 mt-0.5 space-y-0.5 border-l border-fg/10 pl-2">
                  {g.items.map((n) => (
                    <Link key={n.href} href={n.href} className={itemCls(isOn(n.href))} data-nav={n.href} aria-current={isOn(n.href) ? "page" : undefined} onClick={() => setMobile(false)}>
                      <NavIcon name={n.icon} active={isOn(n.href)} size="sm" />{n.label}
                    </Link>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** `compact`: the desktop bar between lg and xl shows the icon only (the name is in the tooltip) so nothing is cut off. */
function PageLink({ n, on, className = "", onClick, compact = false }: { n: NavItem; on: boolean; className?: string; onClick?: () => void; compact?: boolean }) {
  return (
    <Link href={n.href} title={n.label} aria-label={n.label} aria-current={on ? "page" : undefined} className={`${linkCls(on)} ${className}`} data-nav={n.href} onClick={onClick}>
      <NavIcon name={n.icon} active={on} size="sm" /><span className={compact ? "hidden xl:inline" : ""}>{n.label}</span>
    </Link>
  );
}
