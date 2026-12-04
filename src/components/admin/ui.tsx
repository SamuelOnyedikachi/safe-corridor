import { anchorId } from "@/lib/anchors";
import type { ReactNode } from "react";
import type { Viewer } from "@/lib/auth";
import { StaffHeader } from "@/components/StaffHeader";

/** Dark admin page shell that matches the control room and the live map. */
export function AdminPage({ v, active, title, subtitle, actions, children, wide = false }: {
  v: Viewer; active?: string; title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; wide?: boolean;
}) {
  return (
    <div className="min-h-screen bg-deep text-snow">
      <StaffHeader v={v} active={active} />
      <main className={`mx-auto ${wide ? "max-w-7xl" : "max-w-5xl"} space-y-5 p-4 sm:p-6`}>
        <div className="flex flex-wrap items-end gap-3">
          <div className="mr-auto">
            <h1 className="text-xl font-semibold">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-snow/55">{subtitle}</p>}
          </div>
          {actions}
        </div>
        {children}
      </main>
    </div>
  );
}

export function Panel({ title, hint, children, className = "", right, id }: { title?: string; hint?: ReactNode; children: ReactNode; className?: string; right?: ReactNode; id?: string }) {
  return (
    <section id={id ?? (title ? anchorId(title) : undefined)} className={`sc-panel p-4 sm:p-5 ${className}`}>
      {(title || right) && (
        <div className="mb-3 flex flex-wrap items-baseline gap-2">
          {title && <h2 className="font-semibold">{title}</h2>}
          {hint && <span className="text-xs text-snow/45">{hint}</span>}
          {right && <div className="ml-auto">{right}</div>}
        </div>
      )}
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

export function Field({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return <label className={`block text-xs text-snow/60 ${className}`}><span className="mb-1 block">{label}</span>{children}</label>;
}

export function Empty({ children }: { children: ReactNode }) { return <p className="py-6 text-center text-sm text-snow/45">{children}</p>; }

export const ROLE_LABEL: Record<string, string> = {
  owner_admin: "Operator admin", control_operator: "Control operator", park_clerk: "Park clerk", driver: "Driver",
  agency_officer: "Agency officer", central_operator: "Central 24/7", corridor_admin: "Corridor admin", park_manager: "Destination park manager", finance: "Finance",
};
export const TYPE_LABEL: Record<string, string> = { platform: "Platform", company: "Transport operator", park: "Motor park", fleet: "Fleet", agency: "Agency" };
export const fmtWat = (d: Date | null | undefined, withDay = true) => !d ? "—" : new Intl.DateTimeFormat("en-NG", { ...(withDay ? { day: "numeric", month: "short" } : {}), hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }).format(d);
