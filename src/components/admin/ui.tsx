import { anchorId } from "@/lib/anchors";
import type { ReactNode } from "react";
import type { Viewer } from "@/lib/auth";
import { StaffHeader } from "@/components/StaffHeader";
import Link from "next/link";
import { BookOpen } from "lucide-react";
import { PageHeading, CardHeader, iconForPage, type Info, type BackProp } from "./heading";
import { InfoTip } from "@/components/ui/Tooltip";
export { PageHeading, CardHeader, StatCard } from "./heading";
export { InfoTip };

/** Dark admin page shell that matches the control room and the live map. */
export function AdminPage({ v, active, title, actions, children, wide = false, icon, info, back }: {
  v: Viewer; active?: string; title: string; actions?: ReactNode; children: ReactNode; wide?: boolean; icon?: string; info?: Info; back?: BackProp;
}) {
  return (
    <div className="min-h-screen bg-deep text-snow">
      <StaffHeader v={v} active={active} />
      <main data-sc-scroll="page" className={`mx-auto ${wide ? "max-w-7xl" : "max-w-5xl"} space-y-5 p-4 sm:p-6`}>
        <PageHeading icon={icon ?? iconForPage(active, title)} title={title} actions={actions} info={info} back={back} />
        {children}
        <footer className="pt-2 text-xs text-snow/40"><Link href="/docs" className="inline-flex items-center gap-1.5 hover:text-snow"><BookOpen aria-hidden className="h-3.5 w-3.5" />Docs</Link></footer>
      </main>
    </div>
  );
}

export function Panel({ title, hint, children, className = "", right, id, icon, info }: { title?: string; hint?: ReactNode; children: ReactNode; className?: string; right?: ReactNode; id?: string; icon?: string; info?: Info }) {
  return (
    <section id={id ?? (title ? anchorId(title) : undefined)} className={`sc-panel p-4 sm:p-5 ${className}`}>
      <CardHeader icon={icon} title={title} hint={hint} right={right} info={info} />
      {children}
    </section>
  );
}

const TONES: Record<string, string> = {
  ok: "bg-mint/15 text-mint", warn: "bg-amber/15 text-amber", bad: "bg-alert/15 text-[#FF8A8E]", mute: "bg-fg/5 text-snow/55", info: "bg-sky/15 text-sky",
};
export function Badge({ tone = "mute", children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return <span className={`pill ${TONES[tone]}`}>{children}</span>;
}

export function Field({ label, children, className = "", info }: { label: string; children: ReactNode; className?: string; info?: Info }) {
  return <label className={`block text-xs text-snow/60 ${className}`}><span className="mb-1 flex items-center gap-1">{label}{info && <InfoTip text={info.text} doc={info.doc} />}</span>{children}</label>;
}

export function Empty({ children }: { children: ReactNode }) { return <p className="py-6 text-center text-sm text-snow/45">{children}</p>; }

export const ROLE_LABEL: Record<string, string> = {
  owner_admin: "Operator admin", control_operator: "Control operator", park_clerk: "Park clerk", driver: "Driver",
  agency_officer: "Agency officer", central_operator: "Central 24/7", corridor_admin: "Corridor admin", park_manager: "Destination park manager", finance: "Finance", ambulance: "Ambulance crew",
};
export const TYPE_LABEL: Record<string, string> = { platform: "Platform", company: "Transport operator", park: "Motor park", fleet: "Fleet", agency: "Agency", ambulance: "Ambulance service" };
export const fmtWat = (d: Date | null | undefined, withDay = true) => !d ? "—" : new Intl.DateTimeFormat("en-NG", { ...(withDay ? { day: "numeric", month: "short" } : {}), hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
