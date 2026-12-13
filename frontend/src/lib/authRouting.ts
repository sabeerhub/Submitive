export interface AuthHomeInput {
  homePath?: string | null;
  workspaceCount: number;
  fromPath?: string | null;
}

/** Staff (owner/admin/support) land in Monitor only. Everyone else:
 *  zero workspaces = truly new user -> create; one -> straight in;
 *  many -> choose. Never guess "new user" from an unloaded list —
 *  callers must only call this after /auth/me has resolved. */
export function resolveHomePath({ homePath, workspaceCount, fromPath }: AuthHomeInput): string {
  const staff = homePath === "/monitor";
  if (staff) {
    return fromPath?.startsWith("/monitor") ? fromPath : "/monitor";
  }
  if (workspaceCount === 0) return "/onboarding";
  if (
    fromPath &&
    !fromPath.startsWith("/monitor") &&
    !fromPath.startsWith("/onboarding") &&
    fromPath !== "/login" &&
    fromPath !== "/register"
  ) {
    return fromPath;
  }
  return workspaceCount === 1 ? "/dashboard" : "/workspaces";
}

/** Where a protected route should redirect, or null to render.
 *  Loading and load-error are handled by the caller before this runs,
 *  so an empty workspace list here really means zero workspaces. */
export function protectedRedirect(input: {
  pathname: string;
  homePath?: string | null;
  workspaceCount: number;
  requireWorkspace: boolean;
}): string | null {
  const staff = input.homePath === "/monitor";
  if (staff && !input.pathname.startsWith("/monitor")) return "/monitor";
  // A normal user must never render Monitor — not from a stale
  // /monitor URL, a refresh, or a retry after a load error. Only an
  // exact server-issued "/monitor" home_path counts as staff; null,
  // unknown, or stale values are treated as normal users.
  if (!staff && input.pathname.startsWith("/monitor")) {
    if (input.workspaceCount === 0) return "/onboarding";
    return input.workspaceCount === 1 ? "/dashboard" : "/workspaces";
  }
  if (!staff && input.pathname.startsWith("/onboarding") && input.workspaceCount > 0) {
    return input.workspaceCount === 1 ? "/dashboard" : "/workspaces";
  }
  if (!staff && input.requireWorkspace && input.workspaceCount === 0) return "/onboarding";
  return null;
}
