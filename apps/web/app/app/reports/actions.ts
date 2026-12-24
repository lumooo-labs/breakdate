"use server";
// Server actions for /app/reports. Owner: web-billing-reports.
// Every action checks the signed-in user and the plan on the server.
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { createReportLink, revokeReportLink } from "@/lib/reports/links";
import { saveReportSettings, type SettingsField } from "@/lib/reports/settings";

export interface SettingsState {
  status: "idle" | "ok" | "error";
  message?: string;
  errors?: Partial<Record<SettingsField, string>>;
}

export async function saveSettingsAction(_prev: SettingsState, form: FormData): Promise<SettingsState> {
  const user = await getCurrentUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const res = await saveReportSettings(user.id, {
    agencyName: form.get("agencyName"),
    logoUrl: form.get("logoUrl"),
    accentColor: form.get("accentColor"),
  });
  if (!res.ok) return { status: "error", message: res.reason ?? "Check the fields marked below.", errors: res.errors };
  revalidatePath("/app/reports");
  return { status: "ok", message: "Saved. New and existing report links use these settings." };
}

export interface CreateLinkState {
  status: "idle" | "ok" | "error";
  message?: string;
  url?: string;
}

export async function createLinkAction(_prev: CreateLinkState, form: FormData): Promise<CreateLinkState> {
  const user = await getCurrentUser();
  if (!user) return { status: "error", message: "Please sign in again." };
  const raw = String(form.get("client") ?? "");
  if (!raw) return { status: "error", message: "Pick a client, or All projects." };
  const res = await createReportLink(user.id, raw === "all" ? null : raw);
  if (!res.ok) return { status: "error", message: res.reason };
  revalidatePath("/app/reports");
  return { status: "ok", url: res.url };
}

export async function revokeLinkAction(form: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user) return;
  await revokeReportLink(user.id, String(form.get("linkId") ?? ""));
  revalidatePath("/app/reports");
}
