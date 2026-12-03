import { runEscalations, runOverdue } from "@/lib/incidents";
import { runRuleTick } from "@/lib/ingest";
import { flushOutbox } from "@/lib/sms";
import { runRetention } from "@/lib/retention";
import { sql as client } from "@/db";
import { advanceDemo } from "@/lib/demo";
import { generateScheduledTrips } from "@/lib/schedules";

const TICK_MS = Number(process.env.WORKER_TICK_MS ?? 10_000);
let stopping = false;
let lastRetention = 0;
let lastSchedules = 0;

async function tick() {
  await advanceDemo().catch((e) => console.error("[worker] demo tick failed", e));
  const esc = await runEscalations();
  const overdue = await runOverdue();
  const rules = await runRuleTick();
  const sent = await flushOutbox();
  if (Date.now() - lastSchedules > 5 * 60_000) { lastSchedules = Date.now(); const n = await generateScheduledTrips(); if (n) console.log(`[worker] scheduled trips created=${n}`); }
  if (Date.now() - lastRetention > 6 * 3_600_000) { lastRetention = Date.now(); const r = await runRetention(); console.log("[worker] retention", r); }
  if (esc || overdue || rules || sent) console.log(`[worker] escalations=${esc} overdue=${overdue} new_alerts=${rules} messages=${sent}`);
}

async function main() {
  console.log(`[worker] started, tick ${TICK_MS} ms, sms driver ${process.env.SMS_DRIVER ?? "log"}`);
  while (!stopping) {
    try { await tick(); } catch (e) { console.error("[worker] tick failed", e); }
    await new Promise((r) => setTimeout(r, TICK_MS));
  }
  await client.end({ timeout: 5 });
}
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { stopping = true; });
main();
