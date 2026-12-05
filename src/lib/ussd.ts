export type UssdPublicStatus = { headline: string; detail: string | null; eta: string | null } | null;

/** When USSD_CALLBACK_SECRET is set, the callback must present it as ?token= or X-USSD-Token. */
export function ussdAuthorized(req: Request, env: Record<string, string | undefined> = process.env): boolean {
  const want = (env.USSD_CALLBACK_SECRET ?? "").trim();
  if (!want) return true;
  const url = new URL(req.url);
  const got = url.searchParams.get("token") ?? req.headers.get("x-ussd-token") ?? "";
  return got === want;
}

export function formatUssdStatus(s: UssdPublicStatus, code: string): string {
  if (!s) return `END Trip ${code} was not found, or it is not a public service.`;
  const extra = [s.detail, s.eta ? `Arrival window ${s.eta}` : ""].filter(Boolean).join(". ");
  return `END ${s.headline}${extra ? `. ${extra}` : ""}.`;
}
