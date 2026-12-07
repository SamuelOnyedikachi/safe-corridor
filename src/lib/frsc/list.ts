/** FRSC Main 11 Critical Corridors (Always Covered). Order and names as published by FRSC. */
export const FRSC_CORRIDOR_LIST = [
  { key: "frsc-01", n: 1, towns: ["Akwanga", "Lafia", "Makurdi"] },
  { key: "frsc-02", n: 2, towns: ["Jos", "Bauchi", "Gombe"] },
  { key: "frsc-03", n: 3, towns: ["Sokoto", "Tambuwal", "Jega", "Birnin Kebbi"] },
  { key: "frsc-04", n: 4, towns: ["Katsina", "Kano", "Wudil", "Dutse", "Azare", "Potiskum"] },
  { key: "frsc-05", n: 5, towns: ["Kaduna", "Saminaka", "Jos"] },
  { key: "frsc-06", n: 6, towns: ["Abuja", "Kaduna", "Kano"] },
  { key: "frsc-07", n: 7, towns: ["Okene", "Ogori", "Isua", "Owo"] },
  { key: "frsc-08", n: 8, towns: ["Makurdi", "Otukpo", "Obollo-Afor", "9th Mile"] },
  { key: "frsc-09", n: 9, towns: ["Asaba", "Abraka", "Ughelli", "Warri"] },
  { key: "frsc-10", n: 10, towns: ["Ibadan", "Ogere", "Sagamu"] },
  { key: "frsc-11", n: 11, towns: ["Sagamu", "Mowe", "Lagos"] },
] as const;

export const corridorName = (towns: readonly string[]) => towns.join(" – ");
