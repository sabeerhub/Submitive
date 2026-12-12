-- ============================================================================
-- Submitiv share flyer (Sabeer's idea, 2026-12-12)
--
-- Apply AFTER database/schema.sql, the Phase 3E-1 migration and the
-- tracking+grading migration. Safe to re-run (IF NOT EXISTS everywhere).
--
-- Additive only:
--   * forms.course_code  — e.g. 'CSC 308'. Shown big on the share flyer and
--     used in the public slug: /s/csc308-h3vi3 (course + random suffix).
--   * forms.course_title — e.g. 'Operating Systems'. Shown under the code.
-- Both optional; existing forms keep working and the flyer falls back to
-- the form title. The question on the flyer is forms.instructions, falling
-- back to description, then title — no new column needed.
--
-- ROLLBACK: code-only. Deploy the previous backend/frontend; the additive
-- columns are ignored by old code and no data is lost.
-- ============================================================================

alter table forms add column if not exists course_code text;
alter table forms add column if not exists course_title text;
