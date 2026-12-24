// Dashboard layout (/app/**). Owner: web-dashboard.
// Each page checks sign-in itself with requireUser({ returnTo }), because a layout cannot read the
// path. The layout only shows who is signed in. Nothing under /app is indexed.
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";
import { brandIcons } from "@/components/site/brand-icon";
import { getCurrentUser, isAdmin } from "@/lib/auth";

export const metadata: Metadata = {
  title: { default: "Dashboard", template: "%s | Breakdate dashboard" },
  icons: { icon: [...brandIcons.icon] },
  robots: { index: false, follow: false },
};

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const user = await getCurrentUser();
  let admin = false;
  try {
    admin = isAdmin(user);
  } catch {
    admin = false;
  }
  return (
    <DashboardShell user={user} admin={admin}>
      {children}
    </DashboardShell>
  );
}
