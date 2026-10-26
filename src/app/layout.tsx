import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "AG HR System",
  description: "Digital HR Management & Employee Workforce Management System",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: "/icon-192.png",
  },
  manifest: "/manifest.json",
  // iOS: when added to the Home Screen, open as a standalone app (no Safari
  // toolbar) with a normal status bar, and don't turn numbers into phone links.
  appleWebApp: { capable: true, title: "AG HR", statusBarStyle: "default" },
  formatDetection: { telephone: false, email: false, address: false },
};

// viewport-fit=cover lets the page extend under the iPhone notch / home bar;
// the shells then pad themselves with env(safe-area-inset-*) so nothing is
// hidden behind them. Without it Safari letterboxes the page and the fixed
// bottom tab bar sits on top of the home indicator.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#1F4E5F",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-background text-foreground">
        {children}
      </body>
    </html>
  );
}
