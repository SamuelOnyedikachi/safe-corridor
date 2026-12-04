/** Stable in-page anchors for sections and fields, shared by the pages, the knowledge index and the assistant's deep links. */
export const anchorId = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
/** Anchor for a form field by its input name (`#field-licenseNo`); the highlighter finds `[name=licenseNo]`. */
export const fieldAnchor = (name: string) => `field-${name}`;
