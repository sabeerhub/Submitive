import { customAlphabet } from "nanoid";

// Unambiguous alphabet (no 0/O/1/I) for human-shareable slugs.
const randomSuffix = customAlphabet("23456789abcdefghjkmnpqrstuvwxyz", 6);
const randomSlug = customAlphabet("23456789ABCDEFGHJKLMNPQRSTUVWXYZ", 7);

/** "CSC 308" -> "csc308"; "MTH-201/202" -> "mth201202". Empty if no alphanumerics. */
export function courseSlugPart(courseCode: string | null | undefined): string {
  if (!courseCode) return "";
  return courseCode.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
}

/**
 * Public submission slug. With a course code: csc308-h3vi3 (recognizable
 * course + random suffix nobody can guess for another class). Without:
 * the legacy 7-character random slug. Existing slugs never change.
 */
export function buildFormSlug(courseCode?: string | null, suffix: string = randomSuffix()): string {
  const part = courseSlugPart(courseCode);
  return part ? `${part}-${suffix}` : randomSlug();
}
