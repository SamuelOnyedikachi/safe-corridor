"use client";
/** Browser helpers for the AI widgets: shrink photos before upload, record short voice notes, fill a form's fields. */

export async function fileToJpegDataUrl(file: File, max = 1280, quality = 0.82): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Not an image")); i.src = url; });
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", quality);
  } finally { URL.revokeObjectURL(url); }
}

export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
}

export async function postJson<T = Record<string, unknown>>(url: string, body: unknown): Promise<T & { ok: boolean; error?: string; code?: string }> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({ ok: false, error: `Request failed (${r.status})` }));
    return { ...j, ok: r.ok && j.ok !== false };
  } catch { return { ok: false, error: "No connection. Fill the form by hand." } as T & { ok: boolean; error?: string }; }
}

/**
 * Sets values on the named fields of a form the way a person typing would (native setter + input/change events, so React and
 * any listeners see it) and marks them. Selects only accept values that exist as options. Returns what could not be filled.
 */
/**
 * Fills named fields and marks them "ai-filled". Text a person typed, or text another snap filled (e.g. the name read from the
 * ID card), is never overwritten: those fields are reported as kept so the person can compare.
 */
export function fillForm(form: HTMLFormElement, fill: Record<string, string>, source = "ai"): { filled: string[]; skipped: string[]; kept: string[] } {
  const filled: string[] = [], skipped: string[] = [], kept: string[] = [];
  for (const [name, value] of Object.entries(fill)) {
    const el = form.elements.namedItem(name);
    if (!el || el instanceof RadioNodeList) { skipped.push(name); continue; }
    if (el instanceof HTMLSelectElement) {
      if (![...el.options].some((o) => o.value === value)) { skipped.push(name); continue; }
      const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
      set.call(el, value);
    } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "file" || el.type === "password")) { skipped.push(name); continue; }
      const hidden = el instanceof HTMLInputElement && el.type === "hidden";
      // Keep what a person typed (value differs from the page's saved value) or what another snap filled. Saved values
      // (e.g. last year's insurance date) are replaced, highlighted, and only stored when the person saves.
      const typed = el.value !== el.defaultValue && !el.dataset.aiSource;
      const otherSnap = !!el.dataset.aiSource && el.dataset.aiSource !== source;
      if (!hidden && el.value.trim() && el.value !== value && (typed || otherSnap)) { kept.push(name); continue; }
      el.dataset.aiSource = source;
      const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    } else { skipped.push(name); continue; }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    if (!(el instanceof HTMLInputElement && el.type === "hidden")) {
      el.classList.add("ai-filled");
      el.addEventListener("input", () => el.classList.remove("ai-filled"), { once: true });
    }
    filled.push(name);
  }
  return { filled, skipped, kept };
}

/** Records up to `maxSec` seconds of audio. Call start(), then stop() resolves with a data: URL. */
export function recorder(maxSec = 60) {
  let rec: MediaRecorder | null = null, chunks: Blob[] = [], timer: ReturnType<typeof setTimeout> | null = null, done: ((s: string | null) => void) | null = null;
  return {
    async start(onAutoStop?: () => void) {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t));
      rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 32_000 } : undefined);
      chunks = [];
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: rec?.mimeType || "audio/webm" });
        done?.(blob.size ? await blobToDataUrl(blob) : null);
      };
      rec.start();
      timer = setTimeout(() => { if (rec?.state === "recording") { onAutoStop?.(); rec.stop(); } }, maxSec * 1000);
    },
    stop(): Promise<string | null> {
      if (timer) clearTimeout(timer);
      return new Promise((res) => { done = res; if (rec?.state === "recording") rec.stop(); else res(null); });
    },
    onResult(cb: (s: string | null) => void) { done = cb; },
  };
}
