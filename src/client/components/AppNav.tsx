import { Link } from "@tanstack/react-router";
import { AppShell } from "@/client/components/AppShell";
import type { ReactNode } from "react";

const LINKS = [
  { to: "/", label: "Sources" },
  { to: "/query", label: "Query" },
  { to: "/syncs", label: "Syncs" },
  { to: "/crm", label: "CRM" },
  { to: "/http", label: "HTTP" },
  { to: "/api-access", label: "API" },
  { to: "/ai", label: "AI" },
] as const;

/** The app's pages in the AppShell bar. */
export function Page({ children }: { children: ReactNode }) {
  return (
    <AppShell
      nav={
        <nav className="flex min-w-0 items-center gap-3 overflow-x-auto text-sm">
          {LINKS.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              activeOptions={{ exact: link.to === "/" }}
              className="shrink-0 text-muted-foreground transition-colors hover:text-foreground data-[status=active]:font-medium data-[status=active]:text-foreground"
            >
              {link.label}
            </Link>
          ))}
        </nav>
      }
    >
      {children}
    </AppShell>
  );
}
