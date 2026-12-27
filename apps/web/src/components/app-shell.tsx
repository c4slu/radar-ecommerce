"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Calculator, LogOut, Settings, Sparkles, Store, type LucideIcon } from "lucide-react";

interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

const NAV: NavItem[] = [
  { href: "/oportunidades", label: "Oportunidades", icon: Sparkles },
  { href: "/anuncios", label: "Anúncios", icon: Store },
  { href: "/calculadora", label: "Calculadora", icon: Calculator },
  { href: "/configuracoes", label: "Ajustes", icon: Settings },
];

const isActive = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

export interface EnvBadge {
  label: string;
  tone: "info" | "danger";
}

/** Moldura do app na identidade do "Gastos pessoais": barra superior translúcida com controle segmentado. */
export function AppShell({
  children,
  env,
  signOut,
  showSignOut,
}: {
  children: React.ReactNode;
  env: EnvBadge | null;
  signOut: () => Promise<void>;
  showSignOut: boolean;
}) {
  const path = usePathname();
  // tela de login sem a moldura do app
  if (path.startsWith("/login")) return <>{children}</>;

  return (
    <div className="min-h-screen">
      <header className="topbar sticky top-0 z-30 flex h-[60px] items-center gap-3 px-[max(20px,env(safe-area-inset-left))]">
        <Link href="/oportunidades" className="mr-auto whitespace-nowrap text-xl font-bold tracking-[-0.01em]">
          Radar
        </Link>
        <nav aria-label="Principal" className="seg max-w-[62vw]">
          {NAV.map((item) => {
            const Icon = item.icon;
            return (
              <Link key={item.href} href={item.href} aria-current={isActive(path, item.href) ? "page" : undefined}>
                <Icon className="hidden h-4 w-4 sm:block" aria-hidden />
                {item.label}
              </Link>
            );
          })}
        </nav>
        {showSignOut && (
          <form action={signOut}>
            <button className="btn-ghost h-10 w-10 px-0" aria-label="Sair" title="Sair">
              <LogOut className="h-4 w-4" aria-hidden />
            </button>
          </form>
        )}
      </header>
      {env && (
        <div
          role="status"
          className={`px-5 py-1.5 text-center text-xs font-semibold ${env.tone === "danger" ? "bg-[var(--red)] text-white" : "bg-[rgba(100,210,255,0.14)] text-[#64d2ff]"}`}
        >
          {env.label}
        </div>
      )}
      <main className="mx-auto w-full max-w-[1180px] px-5 py-8 sm:px-8 lg:px-12 lg:py-10">{children}</main>
    </div>
  );
}
