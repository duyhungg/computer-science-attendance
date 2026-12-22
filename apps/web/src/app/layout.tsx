import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { SCHOOL_NAME } from "@/components/Brand";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

const font = Inter({
  subsets: ["latin", "vietnamese"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: SCHOOL_NAME,
  description: "Điểm danh lớp học bằng ảnh",
};

export const viewport: Viewport = {
  themeColor: "#004776",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi" className={font.variable}>
      <body className="min-h-dvh font-sans antialiased">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
