"use client";
import { useEffect, useRef, useState } from "react";

/**
 * Live snapshot stream. Tries the WebSocket endpoint (/ws/live, fed by Redis pub/sub) first and
 * falls back to Server-Sent Events (/api/live) when WS is unavailable (e.g. `next dev`, a proxy without upgrade).
 */
export function useLive<T>(initial: T) {
  const [snap, setSnap] = useState<T>(initial);
  const [conn, setConn] = useState<"live" | "reconnecting">("live");
  const [transport, setTransport] = useState<"ws" | "sse">("sse");
  const closed = useRef(false);
  const geo = useRef(new Map<string, [number, number][]>());
  useEffect(() => {
    closed.current = false;
    let ws: WebSocket | null = null;
    let es: EventSource | null = null;
    let wsFails = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // WebSocket snapshots carry no route lines: they arrive once per route in a "routes" message and are filled in here.
    const fill = (d: unknown): T => {
      const s = d as { trips?: { routeId: string; path?: unknown }[] } | null;
      if (!s || !Array.isArray(s.trips)) return d as T;
      return { ...s, trips: s.trips.map((x) => (x.path ? x : { ...x, path: geo.current.get(x.routeId) ?? [] })) } as unknown as T;
    };
    const sse = () => {
      if (closed.current || es) return;
      setTransport("sse");
      es = new EventSource("/api/live");
      es.onmessage = (e) => { setSnap(fill(JSON.parse(e.data))); setConn("live"); };
      es.onerror = () => setConn("reconnecting");
    };
    const connect = () => {
      if (closed.current) return;
      if (typeof WebSocket === "undefined" || wsFails >= 2) return sse();
      let opened = false;
      try { ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/live`); } catch { wsFails = 9; return sse(); }
      ws.onopen = () => { opened = true; wsFails = 0; setTransport("ws"); setConn("live"); };
      ws.onmessage = (e) => { try { const j = JSON.parse(String(e.data));
          if (j && j.type === "routes") for (const [id, p] of Object.entries(j.data as Record<string, [number, number][]>)) geo.current.set(id, p);
          else if (j && j.type === "snapshot") { setSnap(fill(j.data)); setConn("live"); } } catch { /* ignore */ } };
      ws.onclose = () => {
        ws = null;
        if (closed.current) return;
        if (!opened) wsFails++;
        setConn("reconnecting");
        retry = setTimeout(connect, opened ? 1500 : 300);
      };
    };
    connect();
    return () => { closed.current = true; clearTimeout(retry); ws?.close(); es?.close(); };
  }, []);
  return { snap, conn, transport };
}
