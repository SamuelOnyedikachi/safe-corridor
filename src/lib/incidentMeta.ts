import type { Trigger } from "./rules";

export const TRIGGER_LABEL: Record<Trigger, string> = {
  panic: "Panic button", duress: "Duress PIN", passenger_panic: "Passenger SOS", crash: "Crash or sudden stop",
  deviation: "Route deviation", long_stop: "Long unexplained stop", signal_loss: "Signal lost in risk corridor", tamper: "Tracker tamper or jamming",
  breakdown: "Breakdown", accident: "Accident", missing_passenger: "Missing passenger", overdue: "Trip overdue", security: "Security concern", other: "Other incident", geofence: "Geofence zone alert",
};

export const MANUAL_TRIGGERS: Trigger[] = ["breakdown", "accident", "missing_passenger", "overdue", "security", "other", "panic", "crash", "deviation", "long_stop", "signal_loss", "tamper"];
export const REPORTED_BY = ["passenger", "driver", "park_agent", "system", "caller"] as const;
export type ReportedBy = (typeof REPORTED_BY)[number];
export const REPORTED_BY_LABEL: Record<ReportedBy, string> = {
  passenger: "Passenger", driver: "Driver", park_agent: "Park agent", system: "System", caller: "Phone caller",
};
