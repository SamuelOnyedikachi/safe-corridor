"use client";
import { useEffect } from "react";
export function PrintNow() {
  useEffect(() => { const t = setTimeout(() => { if (!navigator.webdriver) window.print(); }, 400); return () => clearTimeout(t); }, []);
  return <button onClick={() => window.print()} className="noprint mt-3 w-full border border-black py-1">Print</button>;
}
