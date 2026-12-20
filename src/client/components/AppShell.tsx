import { Link, useRouterState } from "@tanstack/react-router";
import {
  Bot,
  Building2,
  Database,
  KeyRound,
  RefreshCw,
  Search,
  Webhook,
} from "lucide-react";
import type { ReactNode } from "react";
import { AppFrame, NavGroup, NavItem } from "@/client/components/AppFrame";

/**
 * The frame every page sits in: the Gateway apps' standard sidebar
 * (AppFrame, from the design system) and the page beside it. A page starts
 * with a `PageHeader`.
 */
export function AppShell({
  width,
  children,
}: {
  /** Content width (see AppFrame): narrow for forms and settings. */
  width?: "full" | "narrow";
  children: ReactNode;
}) {
  const pathname = useRouterState({
    select: (s) => (s.resolvedLocation ?? s.location).pathname,
  });
  const at = (path: string) =>
    path === "/" ? pathname === "/" : pathname.startsWith(path);
  return (
    <AppFrame
      appName="Data Connector"
      width={width}
      nav={
        <>
          <NavGroup>
            <NavItem
              icon={<Database />}
              label="Sources"
              active={at("/")}
              render={<Link to="/" />}
            />
            <NavItem
              icon={<Search />}
              label="Query"
              active={at("/query")}
              render={<Link to="/query" />}
            />
            <NavItem
              icon={<RefreshCw />}
              label="Syncs"
              active={at("/syncs")}
              render={<Link to="/syncs" />}
            />
          </NavGroup>
          <NavGroup label="Destinations">
            <NavItem
              icon={<Building2 />}
              label="CRM"
              active={at("/crm")}
              render={<Link to="/crm" />}
            />
            <NavItem
              icon={<Webhook />}
              label="HTTP"
              active={at("/http")}
              render={<Link to="/http" />}
            />
          </NavGroup>
          <NavGroup label="Access">
            <NavItem
              icon={<KeyRound />}
              label="API"
              active={at("/api-access")}
              render={<Link to="/api-access" />}
            />
            <NavItem
              icon={<Bot />}
              label="AI"
              active={at("/ai")}
              render={<Link to="/ai" />}
            />
          </NavGroup>
        </>
      }
    >
      {children}
    </AppFrame>
  );
}
