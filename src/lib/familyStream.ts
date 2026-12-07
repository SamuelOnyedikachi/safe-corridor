/**
 * What a family link may receive while the trip is under way: this one vehicle's position, progress and ETA, nothing else.
 * Built field by field (never spread) so nothing added to the live view later can leak through the stream.
 */
export type FamilyFrame = {
  first: string; status: string; near: string | null; progress: number; emergency: boolean;
  lon: number | null; lat: number | null; heading: number | null; speedKph: number | null;
  updatedAt: string | null; etaFrom: string | null; etaTo: string | null;
  plate: string | null; private: boolean; origin: string | null; destination: string | null; expiresAt: string | null;
};

const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const str = (x: unknown) => (typeof x === "string" ? x : null);

export function familyFrame(s: Record<string, unknown>): FamilyFrame {
  return {
    first: str(s.first) ?? "Your relative", status: str(s.status) ?? "on_the_way", near: str(s.near), progress: num(s.progress) ?? 0, emergency: s.emergency === true,
    lon: num(s.lon), lat: num(s.lat), heading: num(s.heading), speedKph: num(s.speedKph),
    updatedAt: str(s.updatedAt), etaFrom: str(s.etaFrom), etaTo: str(s.etaTo),
    plate: s.private === true ? null : str(s.plate), private: s.private === true, origin: str(s.origin), destination: str(s.destination), expiresAt: str(s.expiresAt),
  };
}
