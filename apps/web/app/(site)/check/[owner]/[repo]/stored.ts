// Shared by the full-list pages under /check/owner/name (findings, steps, fix.diff): the newest
// stored result, read once per request. These pages never start a check or call GitHub, so a link
// from any site costs nothing. Owner: web-weight.
import "server-only";
import type { Metadata } from "next";
import { cache } from "react";
import { getLatestPublicCheck, type CheckSuccess } from "@/lib/checker";
import { parseRepoParams, type RepoRef } from "@/lib/checker/repo-name";

/** The newest stored check of a repo, or null (never checked, not done, or the database is down). */
export const storedCheck = cache(async (fullName: string): Promise<CheckSuccess | null> => getLatestPublicCheck(fullName).catch(() => null));

export function repoRef(owner: string, repo: string): RepoRef | null {
  return parseRepoParams(owner, repo);
}

/** First value of a query parameter. */
export function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Metadata for a full-list page: its own canonical URL, Open Graph tags, out of search indexes. */
export function listMetadata(title: string, description: string, url: string): Metadata {
  return {
    title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, type: "website" },
    twitter: { card: "summary", title, description },
    // Anyone can make a page for any repo, so result pages stay out of search indexes.
    robots: { index: false, follow: true },
  };
}
