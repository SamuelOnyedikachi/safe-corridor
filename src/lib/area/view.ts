/** Remembered Query area overview layout (list is the default). */
export function readAreaQueryView(raw: unknown): "list" | "cards" {
  return raw === "cards" ? "cards" : "list";
}
