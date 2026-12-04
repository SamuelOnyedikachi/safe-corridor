import {
  LayoutDashboard, Map, Radar, CalendarClock, BusFront, CarFront, Siren, Landmark, Wallet, Truck, Users, Upload, Building2, UserCog, ShieldAlert,
  MapPin, CalendarRange, ChartColumn, SlidersHorizontal, ScrollText, CopyCheck, Sparkles, UserRound, Search, Inbox, MessagesSquare, LogOut, ChevronDown, type LucideIcon,
} from "lucide-react";
import type { NavTone } from "@/lib/nav";

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard, Map, Radar, CalendarClock, BusFront, CarFront, Siren, Landmark, Wallet, Truck, Users, Upload, Building2, UserCog, ShieldAlert,
  MapPin, CalendarRange, ChartColumn, SlidersHorizontal, ScrollText, CopyCheck, Sparkles, UserRound, Search, Inbox, MessagesSquare, LogOut, ChevronDown,
};

/** Premium icon on a soft tinted tile (see .sc-ico / .tone-* in globals.css). Works in server and client components. */
export function NavIcon({ name, tone = "mute", size = "md", className = "" }: { name: string; tone?: NavTone; size?: "sm" | "md" | "lg"; className?: string }) {
  const I = ICONS[name] ?? Map;
  return <span aria-hidden className={`sc-ico tone-${tone} ${size === "sm" ? "sc-ico-sm" : size === "lg" ? "sc-ico-lg" : ""} ${className}`}><I /></span>;
}
