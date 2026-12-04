export const IMPORT_KINDS = ["parks", "operators", "staff", "vehicles", "drivers", "routes", "route_stops", "schedules", "passengers"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];

export const KIND_LABEL: Record<ImportKind, string> = {
  parks: "Motor parks", operators: "Operators", staff: "Staff accounts", vehicles: "Vehicles",
  drivers: "Drivers", routes: "Routes", route_stops: "Route stops", schedules: "Schedules", passengers: "Passengers (manifest)",
};

export const TEMPLATES: Record<ImportKind, { headers: string[]; note: string }> = {
  parks: {
    headers: ["name", "stateName", "lgaName", "address", "zone", "lat", "lng", "managingUnion", "status", "parkManagerName", "parkManagerPhone", "chairmanName", "chairmanPhone", "capacity", "operatingHours", "notes", "facilities"],
    note: "Platform-wide if you are a platform admin and leave operator blank. Natural key: name + state (platform) or name within an operator. Zone is filled from the state when blank.",
  },
  operators: {
    headers: ["name", "rcNumber", "frscPermit", "contactPhone", "contactEmail", "status"],
    note: "Natural key: name (or slug). Super admin only. Do not invent phone or email if the source left them blank.",
  },
  staff: {
    headers: ["displayName", "username", "phone", "operator", "role"],
    note: "Do not include a password column. Accounts are created with a one-time temporary password, shown once after commit. Natural key: username or phone.",
  },
  vehicles: {
    headers: ["operatorName", "plate", "makeModel", "capacity", "color", "year", "chassisNo", "trackerDeviceId", "insuranceExpiry", "roadworthinessExpiry", "status"],
    note: "Natural key: operator + plate. Status: active, maintenance, decommissioned. Leave chassis and tracker blank if unknown.",
  },
  drivers: {
    headers: ["operatorName", "firstName", "lastName", "phone", "licenseNo", "licenseExpiry", "bloodGroup", "nin", "nokName", "nokPhone", "status"],
    note: "Natural key: operator + full name, or phone if present. Temporary passwords are issued on create (shown once). Do not put passwords or PINs in the file.",
  },
  routes: {
    headers: ["operatorName", "originPark", "destinationPark", "distanceKm", "durationMin", "fare", "status"],
    note: "Fare is in naira (e.g. 45000) and is stored as kobo. Natural key: operator + origin park + destination park. If operator is omitted during a platform seed, the route is created for every operator.",
  },
  route_stops: {
    headers: ["operatorName", "routeOrigin", "routeDestination", "park", "sequence", "distFromOriginKm", "fareFromOrigin", "travelTimeMin", "notes"],
    note: "Natural key: operator + origin + destination + sequence (or park). Fare from origin is in naira. Leave distance, fare and time blank if unknown.",
  },
  passengers: {
    headers: ["tripCode", "seat", "name", "phone", "nin", "nokName", "nokPhone", "nokRelationship", "ageBand", "fare", "paymentMethod", "consent"],
    note: "Adds passengers to an open trip (boarding or scheduled, manifest not closed) of your operator. NIN is optional (11 digits). consent must be yes: the passenger agreed to the privacy notice. Natural key: trip + seat; existing seats are skipped, never overwritten. No passwords or PINs.",
  },
  schedules: {
    headers: ["operatorName", "originPark", "destinationPark", "plate", "departTime", "days", "validFrom", "validTo", "fare"],
    note: "Days are ISO weekdays 1=Mon … 7=Sun, e.g. 12345 for Mon–Fri. Natural key: operator + route + plate + departTime + days + validFrom.",
  },
};

export interface ImportPreviewRow { row: number; action: "create" | "update" | "skip" | "error"; key: string; message?: string }
export interface ImportResult {
  dryRun: boolean; kind: ImportKind;
  created: number; updated: number; skipped: number; errors: number;
  preview: ImportPreviewRow[];
  temps?: { label: string; username: string; password: string }[];
}
