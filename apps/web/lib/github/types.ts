// The few fields of GitHub REST and webhook payloads the dashboard reads. Owner: web-dashboard.
// Everything is optional or checked at runtime: payloads are data from outside.

export interface GhAccount {
  id?: number;
  login?: string;
  type?: string;
}

export interface GhInstallation {
  id: number;
  account?: GhAccount | null;
  suspended_at?: string | null;
}

export interface GhRepo {
  id: number;
  full_name: string;
  private: boolean;
  default_branch?: string;
  archived?: boolean;
}

export interface GhRef {
  ref: string;
  object: { sha: string; type: string };
}

export interface GhCommit {
  sha: string;
  tree: { sha: string };
}

export interface GhTreeEntry {
  path: string;
  mode: string;
  type: "blob" | "tree" | "commit" | string;
  sha: string;
}

export interface GhTree {
  sha: string;
  tree: GhTreeEntry[];
  truncated?: boolean;
}

export interface GhPull {
  number: number;
  html_url: string;
}
