import { haversineM, type LngLat } from "./geo";

/** Major Nigerian towns used for coarse, town-level public status. Coordinates are approximate town centres. */
export const TOWNS: { name: string; state: string; at: LngLat }[] = [
  { name: "Lagos", state: "Lagos", at: [3.3792, 6.5244] }, { name: "Ikorodu", state: "Lagos", at: [3.5105, 6.6194] },
  { name: "Sagamu", state: "Ogun", at: [3.6476, 6.8322] }, { name: "Abeokuta", state: "Ogun", at: [3.3509, 7.1475] },
  { name: "Ibadan", state: "Oyo", at: [3.947, 7.3775] }, { name: "Ogbomoso", state: "Oyo", at: [4.2667, 8.1333] },
  { name: "Ilorin", state: "Kwara", at: [4.55, 8.5] }, { name: "Ijebu-Ode", state: "Ogun", at: [3.9167, 6.8167] },
  { name: "Ore", state: "Ondo", at: [4.8667, 6.75] }, { name: "Akure", state: "Ondo", at: [5.195, 7.2526] },
  { name: "Benin City", state: "Edo", at: [5.6145, 6.335] }, { name: "Auchi", state: "Edo", at: [6.2667, 7.0667] },
  { name: "Asaba", state: "Delta", at: [6.7333, 6.2] }, { name: "Onitsha", state: "Anambra", at: [6.7833, 6.1667] },
  { name: "Awka", state: "Anambra", at: [7.0667, 6.2104] }, { name: "Enugu", state: "Enugu", at: [7.5083, 6.4584] },
  { name: "Nsukka", state: "Enugu", at: [7.4, 6.8567] }, { name: "Owerri", state: "Imo", at: [7.0333, 5.4833] },
  { name: "Umuahia", state: "Abia", at: [7.4896, 5.5263] }, { name: "Aba", state: "Abia", at: [7.3667, 5.1167] },
  { name: "Port Harcourt", state: "Rivers", at: [7.0134, 4.8156] }, { name: "Uyo", state: "Akwa Ibom", at: [7.9128, 5.0377] },
  { name: "Calabar", state: "Cross River", at: [8.3417, 4.9757] }, { name: "Abakaliki", state: "Ebonyi", at: [8.1137, 6.3249] },
  { name: "Warri", state: "Delta", at: [5.75, 5.5167] }, { name: "Yenagoa", state: "Bayelsa", at: [6.2676, 4.9267] },
  { name: "Lokoja", state: "Kogi", at: [6.7333, 7.8023] }, { name: "Okene", state: "Kogi", at: [6.2333, 7.55] },
  { name: "Abuja", state: "FCT", at: [7.4951, 9.0579] }, { name: "Kaduna", state: "Kaduna", at: [7.4383, 10.5222] },
  { name: "Zaria", state: "Kaduna", at: [7.7, 11.0667] }, { name: "Kano", state: "Kano", at: [8.5167, 12.0] },
  { name: "Katsina", state: "Katsina", at: [7.6, 12.9908] }, { name: "Sokoto", state: "Sokoto", at: [5.2476, 13.0059] },
  { name: "Gusau", state: "Zamfara", at: [6.6641, 12.1704] }, { name: "Birnin Kebbi", state: "Kebbi", at: [4.1975, 12.4539] },
  { name: "Minna", state: "Niger", at: [6.5569, 9.6139] }, { name: "Suleja", state: "Niger", at: [7.1792, 9.1806] },
  { name: "Jos", state: "Plateau", at: [8.8583, 9.8965] }, { name: "Bauchi", state: "Bauchi", at: [9.8442, 10.3158] },
  { name: "Gombe", state: "Gombe", at: [11.1673, 10.2897] }, { name: "Maiduguri", state: "Borno", at: [13.16, 11.8333] },
  { name: "Damaturu", state: "Yobe", at: [11.9608, 11.7469] }, { name: "Yola", state: "Adamawa", at: [12.4954, 9.2035] },
  { name: "Jalingo", state: "Taraba", at: [11.3667, 8.9] }, { name: "Makurdi", state: "Benue", at: [8.5391, 7.7337] },
  { name: "Lafia", state: "Nasarawa", at: [8.5167, 8.4833] }, { name: "Keffi", state: "Nasarawa", at: [7.8736, 8.849] },
  { name: "Dutse", state: "Jigawa", at: [9.3395, 11.7562] }, { name: "Osogbo", state: "Osun", at: [4.5624, 7.7827] },
  { name: "Ado-Ekiti", state: "Ekiti", at: [5.2194, 7.6211] }, { name: "Kabba", state: "Kogi", at: [6.0667, 7.8333] },
  // FRSC critical corridor towns (approximate town centres).
  { name: "Akwanga", state: "Nasarawa", at: [8.4061, 8.9094] }, { name: "Tambuwal", state: "Sokoto", at: [4.6467, 12.4061] },
  { name: "Jega", state: "Kebbi", at: [4.3792, 12.2175] }, { name: "Wudil", state: "Kano", at: [8.8389, 11.8094] },
  { name: "Azare", state: "Bauchi", at: [10.1911, 11.6765] }, { name: "Potiskum", state: "Yobe", at: [11.0711, 11.7128] },
  { name: "Saminaka", state: "Kaduna", at: [8.6872, 10.4133] }, { name: "Ogori", state: "Kogi", at: [6.1439, 7.4486] },
  { name: "Isua", state: "Ondo", at: [5.9161, 7.4542] }, { name: "Owo", state: "Ondo", at: [5.5872, 7.1962] },
  { name: "Otukpo", state: "Benue", at: [8.1311, 7.1904] }, { name: "Obollo-Afor", state: "Enugu", at: [7.5136, 6.9147] },
  { name: "9th Mile", state: "Enugu", at: [7.4219, 6.5170] }, { name: "Abraka", state: "Delta", at: [6.1040, 5.7896] },
  { name: "Ughelli", state: "Delta", at: [5.9945, 5.4900] }, { name: "Ogere", state: "Ogun", at: [3.6500, 6.9667] },
  { name: "Mowe", state: "Ogun", at: [3.4353, 6.8097] },
];

export function nearestTown(p: LngLat) {
  let best = TOWNS[0], bestD = Infinity;
  for (const t of TOWNS) { const d = haversineM(p, t.at); if (d < bestD) { bestD = d; best = t; } }
  return { ...best, distanceKm: Math.round(bestD / 1000) };
}
