import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "VoiceAI - Multilingual AI Voice Assistant",
  description:
    "Experience real-time voice conversations with an AI that understands and responds in multiple languages. Video call, speak naturally, and get intelligent responses instantly.",
  keywords: [
    "AI voice assistant",
    "multilingual AI",
    "voice calling",
    "video chat",
    "speech recognition",
    "Whisper",
    "Gemini AI",
  ],
  openGraph: {
    title: "VoiceAI - Multilingual AI Voice Assistant",
    description:
      "Real-time voice conversations with AI in multiple languages",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="scroll-smooth">
      <body className={`${inter.variable} font-sans antialiased`}>
        {children}
      </body>
    </html>
  );
}
