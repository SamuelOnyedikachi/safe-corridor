"use client";
import { useTransition } from "react";
import { agencyAckAction } from "@/app/incidents/actions";
export function AgencyAck({ id }: { id: string }) {
  const [pending, start] = useTransition();
  return <button disabled={pending} onClick={() => start(() => agencyAckAction(id))} className="btn btn-alert flex-1">{pending ? "…" : "Acknowledge"}</button>;
}
