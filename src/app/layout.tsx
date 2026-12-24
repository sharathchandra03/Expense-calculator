import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { ThemeProvider } from "@/providers/ThemeProvider";
import { AuthProvider } from "@/providers/AuthProvider";
import { AutoSyncProvider } from "@/providers/AutoSyncProvider";
import { UndoProvider } from "@/components/ui/undo-toast";
import { ToastProvider } from "@/components/ui/toast-notification";
import { AppLockProvider } from "@/providers/AppLockProvider";
import { SubscriptionProvider } from "@/providers/SubscriptionProvider";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "PennyFlow - Personal Finance Tracker",
  description: "A local-first personal finance tracker for managing net worth, cash flow, assets, liabilities, and investments.",
  manifest: "/manifest.json",
  applicationName: "PennyFlow",
  alternates: { canonical: "/" },
  robots: { index: true, follow: true },
  openGraph: { title: "PennyFlow", description: "Private, local-first personal finance tracker.", type: "website" },
  icons: {
    icon: [
      { url: "/Favicon assets/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/Favicon assets/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/Favicon assets/favicon.ico", sizes: "48x48" },
    ],
    apple: [
      { url: "/Favicon assets/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover' as const,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#6d5efc' },
    { media: '(prefers-color-scheme: dark)', color: '#15131f' },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider defaultTheme="light" storageKey="finance-os-theme">
          <AuthProvider>
            <SubscriptionProvider>
              <AutoSyncProvider>
                <AppLockProvider>
                  <UndoProvider>
                    <ToastProvider>
                      {children}
                    </ToastProvider>
                  </UndoProvider>
                </AppLockProvider>
              </AutoSyncProvider>
            </SubscriptionProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
