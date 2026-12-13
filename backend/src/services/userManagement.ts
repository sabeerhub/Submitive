import type { MonitorRole } from "./monitor.js";
export type UserAction = "view"|"password_reset"|"verify_email"|"workspace_role"|"remove_workspace"|"disable"|"enable"|"monitor_role"|"delete";
const RANK: Record<MonitorRole, number> = { support: 1, admin: 2, owner: 3 };
const MINIMUM: Record<UserAction, MonitorRole> = {
  view: "support", password_reset: "admin", verify_email: "admin",
  workspace_role: "admin", remove_workspace: "admin",
  disable: "owner", enable: "owner", monitor_role: "owner", delete: "owner",
};
export function canDoUserAction(role: MonitorRole | null | undefined, action: UserAction): boolean {
  return !!role && RANK[role] >= RANK[MINIMUM[action]];
}
export function anonymizedEmail(ownerId: string): string {
  return `deleted-${ownerId}@deleted.invalid`;
}
export function isProtectedAccount(args:{targetEmail:string; actorEmail:string; foundingOwners:string[]}): boolean {
  const t=args.targetEmail.trim().toLowerCase();
  return t===args.actorEmail.trim().toLowerCase() || args.foundingOwners.map(e=>e.toLowerCase()).includes(t);
}
