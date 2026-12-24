"use server";
// Server actions for /app/billing. Owner: web-billing-reports.
// Each action checks the signed-in user itself; the page rendering the form is not a security boundary.
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { chooseFixNowRepo } from "@/lib/billing/fixnow";

export interface AttachRepoState {
  status: "idle" | "ok" | "error";
  message?: string;
}

export async function attachRepoAction(_prev: AttachRepoState, form: FormData): Promise<AttachRepoState> {
  const user = await getCurrentUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const purchaseId = String(form.get("purchaseId") ?? "");
  const repo = String(form.get("repo") ?? "");
  // Picks the repo without locking the pass: it locks when the repo is added or first scanned.
  const res = await chooseFixNowRepo(user.id, purchaseId, repo);
  if (!res.ok) return { status: "error", message: res.reason };
  revalidatePath("/app/billing");
  return { status: "ok", message: `This pass now covers ${res.repoFullName}. Add it from Add project.` };
}
