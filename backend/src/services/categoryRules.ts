import { AppError } from "../middleware/errorHandler.js";
export function validateCategoryRules(body: {category?: string; closes_at?: string|null; allow_late?: boolean; duplicate_policy?: string}) {
  if (body.category === "assignment") {
    if (!body.closes_at) throw new AppError("Assignment needs a deadline.", 422);
    if (body.allow_late) throw new AppError("Assignment cannot allow late submission. After deadline, link is unavailable.", 422);
    if (body.duplicate_policy && body.duplicate_policy !== "one_per_matric") throw new AppError("Assignment allows one submission per registration number.", 422);
  }
}
