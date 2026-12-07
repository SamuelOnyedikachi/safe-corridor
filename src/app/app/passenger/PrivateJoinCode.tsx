import QRCode from "qrcode";
import { Users } from "lucide-react";
import { issueJoinCredentials } from "@/lib/walkon";

/** Lets companions join the private trip from their own phones: scan the QR, or type the plate and the 4-digit PIN (changes every 10 min). */
export async function PrivateJoinCode({ tripId, plate }: { tripId: string; plate: string }) {
  const c = await issueJoinCredentials(tripId).catch(() => null);
  if (!c || "error" in c) return null;
  const qr = await QRCode.toDataURL(c.qrUrl, { margin: 1, width: 180, color: { dark: "#0B1426", light: "#FFFFFF" } });
  return (
    <details className="card group overflow-hidden" data-testid="private-join-code">
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-mint/12 text-mint"><Users className="h-4 w-4" aria-hidden /></span>
        <span className="min-w-0 flex-1"><b className="block text-sm">Companions join from their phones</b><span className="block text-xs text-snow/55">They must be at the car, with location on.</span></span>
      </summary>
      <div className="grid place-items-center gap-3 border-t border-fg/[0.06] p-5 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qr} alt="Join this trip" width={180} height={180} className="rounded-xl" />
        <p className="text-sm">Or open <b>/join</b> and enter <b className="tabular">{plate}</b> with PIN <b className="tabular tracking-[.2em]">{c.pin}</b></p>
        <p className="text-xs text-snow/50">The PIN changes every 10 minutes.</p>
      </div>
    </details>
  );
}
