import { requireViewer } from "@/lib/guard";
import { canImport, isSuper, tenantIdsWith } from "@/lib/permissions";
import { AdminPage, Panel } from "@/components/admin/ui";
import { ImportPanel } from "@/components/admin/ImportPanel";
import { IMPORT_KINDS, KIND_LABEL } from "@/lib/import/kinds";

export const dynamic = "force-dynamic";
export const metadata = { title: "Import" };

export default async function ImportPage() {
  const v = await requireViewer((x) => canImport(x) || tenantIdsWith(x, ["park_clerk"]).length > 0, "/admin/import");
  const kinds = canImport(v) ? IMPORT_KINDS.filter((k) => k !== "operators" || isSuper(v)) : IMPORT_KINDS.filter((k) => k === "passengers");
  return (
    <AdminPage v={v} active="/admin/import" title="Import" subtitle="Upload a CSV or Excel file, preview the rows, then commit. Imports are upserted by a natural key and written to the audit log. Do not put passwords in a staff or driver file.">
      {kinds.map((k) => (
        <Panel key={k} title={KIND_LABEL[k]}><ImportPanel kind={k} /></Panel>
      ))}
    </AdminPage>
  );
}
