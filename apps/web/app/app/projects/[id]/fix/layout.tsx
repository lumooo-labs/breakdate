// Sign-in and ownership for /app/projects/[id]/fix, checked in a layout. Owner: web-dashboard.
// The page has a loading.tsx (preparing a fix downloads the repo), and a loading boundary starts
// the streamed response with a 200 before the page itself runs. A layout sits above that boundary,
// so a signed-out visitor gets a real redirect to sign-in (back to this page), and someone else's
// project a real 404, before any loading screen is sent.
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import { isUuid } from "@/lib/dashboard/http";
import { getProjectForUser } from "@/lib/dashboard/projects";

export default async function FixLayout({ children, params }: { children: ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await requireUser({ returnTo: isUuid(id) ? `/app/projects/${id}/fix` : "/app" });
  if (!isUuid(id) || !(await getProjectForUser(user.id, id))) notFound();
  return children;
}
