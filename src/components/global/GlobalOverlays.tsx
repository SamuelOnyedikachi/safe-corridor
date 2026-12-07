"use client";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { MessagesDrawer } from "@/components/messages/MessagesDrawer";
import { messages } from "@/components/messages/store";
import { Copilot } from "@/components/copilot/Copilot";
import { CopilotLauncher } from "@/components/copilot/Launcher";
import { flashAnchor } from "@/lib/client/anchor";
import { ThemeHotkey } from "@/components/global/ThemeHotkey";
import { NavRestore } from "@/components/global/NavRestore";
import { MovementTracker } from "@/components/global/MovementTracker";
import { hydrateMapPrefs, setMapStyle, setMarkers } from "@/lib/client/mapStyle";
import { MARKERS_KEY, STYLE_KEY, normalizeMapStyle } from "@/lib/theme";

type Me = { signedIn: boolean; ai: boolean; messages: boolean; prefs?: { mapStyle?: string; markers?: string }; movement?: { location: boolean; motion: boolean } };

/** A new device (nothing saved locally yet) takes the style saved on the account. */
function adoptAccountPrefs(p: Me["prefs"]) {
  try {
    if (p?.mapStyle && normalizeMapStyle(p.mapStyle) && !localStorage.getItem(STYLE_KEY)) setMapStyle(normalizeMapStyle(p.mapStyle)!, { remote: false });
    if ((p?.markers === "symbol" || p?.markers === "realistic") && !localStorage.getItem(MARKERS_KEY)) setMarkers(p.markers, { remote: false });
  } catch { /* private mode */ }
}
/** Hidden on print views and kiosk-like screens. */
const QUIET = /^\/(ticket\/[^/]+\/print|login|app\/[^/]+\/login)/;

/**
 * Overlays that live in the root layout and so survive client-side navigation: the assistant (panel + launcher), the
 * messages drawer, the Day/Night shortcut, opt-in ride memory, and the #anchor highlighter used by assistant deep links.
 */
export function GlobalOverlays() {
  const path = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => { hydrateMapPrefs(); }, []);
  useEffect(() => {
    let off = false;
    fetch("/api/me", { cache: "no-store" }).then((r) => r.json()).then((j: Me) => { if (!off) { setMe(j); if (j.signedIn) adoptAccountPrefs(j.prefs); if (j.messages) messages.enable(); } }).catch(() => {});
    return () => { off = true; };
  }, [path === "/login" ? "login" : "app"]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (location.hash.length > 1) flashAnchor(location.hash); }, [path]);
  const quiet = !me?.signedIn || QUIET.test(path);
  return (
    <>
      <ThemeHotkey />
      <NavRestore />
      {me?.signedIn && <MovementTracker initial={me.movement ?? { location: false, motion: false }} />}
      {!quiet && me.messages && <MessagesDrawer />}
      {!quiet && me.ai && <><Copilot /><CopilotLauncher /></>}
    </>
  );
}
