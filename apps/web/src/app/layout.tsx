import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import { AppShell, type EnvBadge } from "@/components/app-shell";
import { supabaseConfigured } from "@/lib/supabase/server";
import { signOut } from "./login/actions";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = { title: "Radar", description: "Oportunidades, fornecedores, estoque e lucro no Mercado Livre" };
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#000000",
  colorScheme: "dark",
};

/** Em qual banco o app está: evita confundir desenvolvimento com produção. */
function envBadge(): EnvBadge | null {
  if (process.env.VERCEL) return null;
  if (process.env.RADAR_DEV_ON_PROD === "1") return { label: "ATENÇÃO: .env.local aponta para o banco de PRODUÇÃO", tone: "danger" };
  if (process.env.RADAR_ENV === "dev") return { label: "Ambiente DEV", tone: "info" };
  return { label: "LOCAL • banco de produção", tone: "danger" };
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // identidade do app de gastos: só tema escuro (a classe .dark ativa as variantes dark:)
    <html lang="pt-BR" className="dark">
      <body className={`${inter.variable} min-h-screen font-sans antialiased`}>
        <AppShell env={envBadge()} signOut={signOut} showSignOut={supabaseConfigured()}>
          {children}
        </AppShell>
      </body>
    </html>
  );
}
