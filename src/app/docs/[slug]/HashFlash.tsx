"use client";
import { useEffect } from "react";

/** Scrolls to and briefly highlights the section named in the URL hash (tooltip "Learn more" links and assistant deep links). */
export function HashFlash() {
  useEffect(() => {
    const go = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      const el = id ? document.getElementById(id) : null;
      if (!el) return;
      el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      el.classList.remove("sc-flash"); void el.offsetWidth; el.classList.add("sc-flash");
      setTimeout(() => el.classList.remove("sc-flash"), 2200);
    };
    const t = setTimeout(go, 60);
    addEventListener("hashchange", go);
    return () => { clearTimeout(t); removeEventListener("hashchange", go); };
  }, []);
  return null;
}
