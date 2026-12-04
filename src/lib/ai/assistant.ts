import { z } from "zod";
import { and, desc, eq, gt } from "drizzle-orm";
import { db, schema } from "@/db";
import { publicTripStatus } from "@/lib/publicStatus";
import { runAi, extractJson, type AiActor } from "./run";
import { heuristicIntent, type AssistantIntent } from "./local";
import { maskPii } from "./mask";
import { ASSISTANT_LANGS, type AssistantLang } from "./shared";

type Lang = AssistantLang;
const T: Record<Lang, { you: string; none: string; report: string; other: string; eta: string }> = {
  en: { you: "Your trip", none: "I can't find a trip for this phone number in the last two weeks. If the park did not register you, add it under My travels.", report: "I'm sorry. I can send this to the control room for your trip. Tap “Send report”. If anyone is in danger, call 112 now.", other: "I can tell you where your bus is (delayed, town level only) or help you report a problem. In an emergency call 112.", eta: "Expected arrival" },
  pcm: { you: "Your motor", none: "I no see any trip for this number for the last two weeks. If the park no register you, add am for My travels.", report: "Sorry o. I fit send this one give the control room for your trip. Press “Send report”. If person dey for danger, call 112 now now.", other: "I fit tell you where your motor dey (e go late small, na town level), or help you report wahala. For emergency, call 112.", eta: "E suppose reach" },
  ha: { you: "Motarka", none: "Ban ga wata tafiya da wannan lambar waya ba cikin makonni biyu da suka wuce. Idan tasha ba ta yi maka rajista ba, ƙara ta a My travels.", report: "Yi haƙuri. Zan iya aika wannan zuwa ɗakin kulawa na tafiyarka. Danna “Send report”. Idan wani yana cikin haɗari, kira 112 yanzu.", other: "Zan iya gaya maka inda motarka take (a jinkirce, matakin gari kawai), ko in taimaka maka ka kai rahoton matsala. Idan gaggawa ce, kira 112.", eta: "Ana sa ran isowa" },
  yo: { you: "Ọkọ̀ yín", none: "Mi ò rí ìrìn-àjò kankan fún nọ́mbà fóònù yìí láàrin ọ̀sẹ̀ méjì sẹ́yìn. Bí ibùdókọ̀ kò bá forúkọ yín sílẹ̀, ẹ fi kún un ní My travels.", report: "Ẹ pẹ̀lẹ́. Mo lè fi èyí ránṣẹ́ sí yàrá ìṣàkóso fún ìrìn-àjò yín. Ẹ tẹ “Send report”. Bí ẹnikẹ́ni bá wà nínú ewu, ẹ pe 112 báyìí.", other: "Mo lè sọ ibi tí ọkọ̀ yín wà (ó pẹ́ díẹ̀, ní ìpele ìlú nìkan), tàbí kí n ràn yín lọ́wọ́ láti jábọ̀ ìṣòro. Fún pàjáwìrì, ẹ pe 112.", eta: "A retí pé yóò dé" },
  ig: { you: "Ụgbọ gị", none: "Ahụghị m njem ọ bụla maka nọmba ekwentị a n'izu abụọ gara aga. Ọ bụrụ na ọdụ ụgbọ ahụ edebanyeghị gị, tinye ya na My travels.", report: "Ndo. Enwere m ike iziga nke a n'ụlọ njikwa maka njem gị. Pịa “Send report”. Ọ bụrụ na mmadụ nọ n'ihe ize ndụ, kpọọ 112 ugbu a.", other: "Enwere m ike ịgwa gị ebe ụgbọ gị dị (o na-egbu oge ntakịrị, n'ọkwa obodo naanị), ma ọ bụ nyere gị aka ịkọ nsogbu. Maka ihe mberede, kpọọ 112.", eta: "A na-atụ anya ọbịbịa" },
};

const Answer = z.object({
  intent: z.enum(["where", "report", "other"]).catch("other"),
  lang: z.enum(Object.keys(ASSISTANT_LANGS) as [Lang, ...Lang[]]).catch("en"),
  reply: z.preprocess((v) => (v == null ? null : maskPii(String(v)).slice(0, 700)), z.string().nullable()).catch(null),
});

/** The passenger's own trips (by their phone), as the PUBLIC status: 30-minute delayed and town level. Nothing about other passengers. */
export async function ownTripStatuses(phoneHash: string) {
  const rows = await db.select({ code: schema.trips.code, at: schema.trips.scheduledAt, pid: schema.passengers.id, tripId: schema.trips.id, status: schema.trips.status }).from(schema.passengers)
    .innerJoin(schema.trips, eq(schema.trips.id, schema.passengers.tripId))
    .where(and(eq(schema.passengers.phoneHash, phoneHash), gt(schema.trips.scheduledAt, new Date(Date.now() - 14 * 86_400_000))))
    .orderBy(desc(schema.trips.scheduledAt)).limit(3);
  const out = [];
  for (const r of rows) {
    const s = await publicTripStatus(r.code);
    if (s) out.push({ code: s.code, tripId: r.tripId, tripStatus: r.status, route: `${s.origin} → ${s.destination}`, operator: s.operator, headline: s.headline, detail: s.detail, eta: s.eta });
  }
  return out;
}

export type AssistantReply = { reply: string; intent: AssistantIntent["intent"]; lang: Lang; offerReport: boolean; tripId: string | null; ai: boolean };

export async function assistantAnswer(message: string, phoneHash: string | null, actor: AiActor): Promise<AssistantReply> {
  const clean = maskPii(message).slice(0, 500);
  const trips = phoneHash ? await ownTripStatuses(phoneHash) : [];
  const facts = trips.map((t) => ({ code: t.code, route: t.route, operator: t.operator, status: t.headline, detail: t.detail, eta: t.eta }));
  const out = await runAi("assistant", actor, clean.length + JSON.stringify(facts).length, (p) => p.text({
    task: "assistant",
    system: "You are the Safe Corridor passenger helper in Nigeria. Reply in the passenger's language (English, Nigerian Pidgin, Hausa, Yoruba or Igbo). Only use the trip facts given; they are delayed and town-level on purpose: never claim an exact location or live position. Never mention other passengers. If someone may be in danger, tell them to call 112. Answer with one JSON object only.",
    prompt: `Trip facts for this passenger only: ${JSON.stringify(facts)}\nReturn JSON with keys: intent (where = asking where the bus is or when it arrives; report = reporting a problem or danger; other), lang (en, pcm, ha, yo or ig), reply (2–3 short sentences in that language).\n<input>${clean}</input>`,
    maxTokens: 250, temperature: 0.2,
  }));
  const h = heuristicIntent(clean);
  let intent = h.intent, lang = h.lang, reply: string | null = null, ai = false;
  if (out.ok) {
    const p = Answer.safeParse(extractJson(out.value) ?? {});
    if (p.success) { intent = p.data.intent; lang = p.data.lang; reply = p.data.reply; ai = true; }
  }
  const t = T[lang];
  const live = trips.find((x) => x.tripStatus === "departed") ?? trips[0];
  if (intent === "where") {
    // The where-answer always carries the server's own coarse status text, so a model can never invent a position.
    const status = trips.length ? trips.slice(0, 2).map((x) => `${t.you} ${x.code} (${x.route}): ${x.headline}${x.detail ? `. ${x.detail}` : ""}${x.eta ? `. ${t.eta}: ${x.eta}` : ""}.`).join("\n") : t.none;
    return { reply: reply && trips.length ? `${reply}\n\n${status}` : status, intent, lang, offerReport: false, tripId: live?.tripId ?? null, ai };
  }
  if (intent === "report") return { reply: reply ?? t.report, intent, lang, offerReport: true, tripId: live?.tripId ?? null, ai };
  return { reply: reply ?? t.other, intent, lang, offerReport: false, tripId: live?.tripId ?? null, ai };
}
