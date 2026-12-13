export interface NotificationPrefs {
  new_submission_email: boolean;
  deadline_email: boolean;
  team_invite_email: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  new_submission_email: true,
  deadline_email: true,
  team_invite_email: true,
};

/** Stored prefs may be missing/partial on older rows — default every key on. */
export function normalizeNotificationPrefs(raw: unknown): NotificationPrefs {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    new_submission_email: obj.new_submission_email !== false,
    deadline_email: obj.deadline_email !== false,
    team_invite_email: obj.team_invite_email !== false,
  };
}

export function prefEnabled(raw: unknown, key: keyof NotificationPrefs): boolean {
  return normalizeNotificationPrefs(raw)[key];
}

/** Only the workspace owner may delete it; admins/members leave instead. */
export function canDeleteWorkspace(role: string | null): boolean {
  return role === "owner";
}

export function canEditWorkspace(role: string | null): boolean {
  return role === "owner" || role === "admin";
}
