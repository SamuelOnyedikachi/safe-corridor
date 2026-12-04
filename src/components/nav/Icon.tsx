import {
  LayoutDashboard, Map, Radar, CalendarClock, BusFront, CarFront, Siren, Landmark, Wallet, Truck, Users, Upload, Building2, UserCog, ShieldAlert,
  MapPin, CalendarRange, ChartColumn, SlidersHorizontal, ScrollText, CopyCheck, Sparkles, UserRound, Search, Inbox, MessagesSquare, LogOut, ChevronDown,
  Gauge, Activity, Clock, Route, KeyRound, ShieldCheck, FileText, Database, Banknote, Receipt, CreditCard, Bell, Flag, Fingerprint, Smartphone, Palette,
  Globe, Package, Cpu, BrainCircuit, Flame, FileSearch, Plus, Settings2, MapPinned, Wrench, TriangleAlert, ListChecks, Server, MessageSquare, Radio,
  Download, Layers, History, Link2, Scale, CircleCheck, UserPlus, Lock, Ticket, ClipboardList, Hourglass, CalendarPlus, HeartPulse, Eye, FileUp, Phone,
  UsersRound, Navigation, Timer, ArrowLeftRight, Bus, Info, Shield, Key, Mail, Ambulance, ClipboardCheck, Hexagon, type LucideIcon,
} from "lucide-react";

const ICONS: Record<string, LucideIcon> = {
  LayoutDashboard, Map, Radar, CalendarClock, BusFront, CarFront, Siren, Landmark, Wallet, Truck, Users, Upload, Building2, UserCog, ShieldAlert,
  MapPin, CalendarRange, ChartColumn, SlidersHorizontal, ScrollText, CopyCheck, Sparkles, UserRound, Search, Inbox, MessagesSquare, LogOut, ChevronDown,
  Gauge, Activity, Clock, Route, KeyRound, ShieldCheck, FileText, Database, Banknote, Receipt, CreditCard, Bell, Flag, Fingerprint, Smartphone, Palette,
  Globe, Package, Cpu, BrainCircuit, Flame, FileSearch, Plus, Settings2, MapPinned, Wrench, TriangleAlert, ListChecks, Server, MessageSquare, Radio,
  Download, Layers, History, Link2, Scale, CircleCheck, UserPlus, Lock, Ticket, ClipboardList, Hourglass, CalendarPlus, HeartPulse, Eye, FileUp, Phone,
  UsersRound, Navigation, Timer, ArrowLeftRight, Bus, Info, Shield, Key, Mail, Ambulance, ClipboardCheck, Hexagon,
};

/**
 * Monochrome icon on a soft neutral tile (see .sc-ico in globals.css). It takes the colour of the text beside it (currentColor);
 * when `active` it turns the site green. `tone` is accepted for old call sites and ignored. Works in server and client components.
 */
export function NavIcon({ name, active = false, size = "md", className = "" }: { name: string; active?: boolean; tone?: string; size?: "sm" | "md" | "lg"; className?: string }) {
  const I = ICONS[name] ?? Map;
  return <span aria-hidden data-on={active ? "true" : undefined} className={`sc-ico ${size === "sm" ? "sc-ico-sm" : size === "lg" ? "sc-ico-lg" : ""} ${className}`}><I /></span>;
}
