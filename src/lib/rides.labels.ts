/** Client-safe ride labels and formatting (no server imports). */
export const RIDE_STATUS: Record<string, string> = { searching: "Finding a driver", offered: "Asking a driver", accepted: "Driver on the way", arrived: "Driver at pickup", in_progress: "On the ride", completed: "Arrived", cancelled: "Cancelled", expired: "No driver found" };
export const naira = (kobo: number | null | undefined) => (kobo == null ? "—" : `₦${Math.round(kobo / 100).toLocaleString("en-NG")}`);
export const dist = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10_000 ? 1 : 0)} km`);

/** Bolt, Uber and inDrive with pickup and drop-off filled in where the app supports it. */
export function deepLinks(p: [number, number], d: [number, number], dropLabel = "") {
  const q = (n: number) => n.toFixed(6);
  return [
    { id: "bolt", name: "Bolt", url: `https://bolt.eu/ride/?pickup_lat=${q(p[1])}&pickup_lng=${q(p[0])}&destination_lat=${q(d[1])}&destination_lng=${q(d[0])}` },
    { id: "uber", name: "Uber", url: `https://m.uber.com/ul/?action=setPickup&pickup[latitude]=${q(p[1])}&pickup[longitude]=${q(p[0])}&dropoff[latitude]=${q(d[1])}&dropoff[longitude]=${q(d[0])}&dropoff[nickname]=${encodeURIComponent(dropLabel)}` },
    { id: "indrive", name: "inDrive", url: `https://indrive.com/en/home/?from=${q(p[1])},${q(p[0])}&to=${q(d[1])},${q(d[0])}` },
  ];
}
