import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DocSaver Vault — Private Case File Management",
  description:
    "Invite-only legal and official case file management backed by a private 5 TB Google Drive vault.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
      <html lang="en" className="h-full antialiased">
        <body className="min-h-full flex flex-col bg-[#fafaf9] text-[#18181b] font-sans">
          {children}
        </body>
      </html>
      );
}
