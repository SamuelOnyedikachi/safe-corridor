import "./globals.css";
import type { Metadata, Viewport } from "next";
import { THEME_BOOT_SCRIPT } from "@/lib/theme";
import { GlobalOverlays } from "@/components/global/GlobalOverlays";

export const metadata: Metadata = {
  title: { default: "Safe Corridor", template: "%s · Safe Corridor" },
  description: "Road trip tracking and emergency response for Nigerian transport.",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icons/icon.svg", apple: "/icons/icon-192.png" },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = { themeColor: "#0B1426", width: "device-width", initialScale: 1 };

/**
 * The site theme follows the saved map style (Night = dark, Day/OSM = light). The boot script sets <html data-theme>
 * before first paint. GlobalOverlays (AI assistant and the messages drawer) live here, in the shared root layout, so
 * they stay mounted and keep their state while the user moves between pages.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-NG" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-night text-snow">
        {children}
        <GlobalOverlays />
        <script dangerouslySetInnerHTML={{ __html: `if('serviceWorker' in navigator){addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}))}` }} />
      </body>
    </html>
  );
}
