/** Zone event labels, safe for client components (no database imports). */
export const EVENT_LABEL: Record<string, string> = { enter: "Entered", exit: "Left", dwell: "Dwell", depart: "Left park" };
export const OUTCOME_LABEL: Record<string, string> = {
  alarm: "Alarm raised", notified: "Control room notified", logged: "Logged", outside_hours: "Outside active hours", warned: "Warning sent", acknowledged: "Warning acknowledged", unacknowledged: "Not acknowledged: alarm raised",
  suppressed: "Not sent (rate limit)", no_driver: "No driver to warn", departed: "Trip departed", not_released: "Left without release",
};
export const OUTCOME_TONE: Record<string, "ok" | "warn" | "bad" | "mute" | "info"> = {
  alarm: "bad", not_released: "bad", unacknowledged: "bad", acknowledged: "ok", notified: "info", warned: "warn", departed: "ok", logged: "mute", outside_hours: "mute", suppressed: "mute", no_driver: "mute",
};
