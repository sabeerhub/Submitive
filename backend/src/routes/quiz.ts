import { Router } from "express";
import { z } from "zod";
import { stringify } from "csv-stringify/sync";
import { supabase } from "../config/supabase.js";
import { requireAuth } from "../middleware/auth.js";
import { AppError } from "../middleware/errorHandler.js";
import { quizAiLimiter, aiAccountLimiter, quizPublicLimiter, publicReadLimiter } from "../middleware/rateLimiter.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { recordEvent } from "../services/errorEvents.js";
import { neutralizeCsvRows } from "../utils/csvSafety.js";
import { getWorkspaceRole } from "../services/authorization.js";
import { buildFormSlug } from "../services/slug.js";
import {
  quizQuestionInputSchema,
  normalizeQuizRegistration,
  buildStudentPaper,
  rebuildStudentPaper,
  gradeAttempt,
  quizWindowState,
  quizClosedForRevision,
  answersToGradeAtSubmit,
  attemptTimeUp,
  isMissingOnConflictTarget,
  missingGradedAnswers,
  newAttemptToken,
  attemptTokenMatches,
  generateQuizQuestionsWithAi,
  type StoredQuestion,
} from "../services/quiz.js";

/**
 * Quiz Generator API (replaces Templates).
 * Lecturer routes: workspace owner/admin only, same rule as review (D1).
 * Student routes: public, no account — registration number only, one
 * attempt per reg number, server clock, server grading, answer key never
 * leaves this file's lecturer responses.
 */
export const quizRouter = Router();

const quizInputSchema = z.object({
  workspace_id: z.string().uuid("Choose a workspace first."),
  title: z.string().trim().min(1, "Give the quiz a title.").max(200),
  course_code: z.string().trim().max(40).optional().nullable(),
  course_title: z.string().trim().max(200).optional().nullable(),
  start_window_minutes: z.number().int().min(1).max(10080).default(10),
  duration_minutes: z.number().int().min(1).max(600).default(20),
  opens_at: z.string().datetime().optional().nullable(),
  questions: z.array(quizQuestionInputSchema).max(200).default([]),
});

async function assertCanManageQuiz(ownerId: string, workspaceId: string) {
  const role = await getWorkspaceRole(ownerId, workspaceId);
  if (!role) throw new AppError("Not found", 404);
  if (role !== "owner" && role !== "admin") {
    throw new AppError("Only workspace owners and admins can manage quizzes.", 403);
  }
}

async function getManagedQuiz(ownerId: string, quizId: string) {
  const { data: quiz, error } = await supabase.from("quizzes").select("*").eq("id", quizId).maybeSingle();
  if (error) throw new AppError(error.message, 500);
  if (!quiz) throw new AppError("Not found", 404);
  await assertCanManageQuiz(ownerId, quiz.workspace_id);
  return quiz;
}

async function loadQuestions(quizId: string): Promise<StoredQuestion[]> {
  const { data, error } = await supabase
    .from("quiz_questions")
    .select("id, question, question_type, options, correct_index, difficulty, marks, explanation, source_ref, source, position")
    .eq("quiz_id", quizId)
    .order("position", { ascending: true });
  if (error) throw new AppError(error.message, 500);
  return (data ?? []).map((q) => ({ ...q, marks: Number(q.marks) }));
}

async function replaceQuestions(quizId: string, questions: z.infer<typeof quizQuestionInputSchema>[]) {
  const rows = questions.map((q, i) => ({
    position: i, question: q.question, question_type: q.question_type,
    options: q.options, correct_index: q.correct_index, difficulty: q.difficulty,
    marks: 1, explanation: q.explanation || null, source_ref: q.source_ref || null, source: q.source,
  }));
  // One transaction in Postgres; draft/attempt lock re-checked inside it.
  const { error: rpcError } = await supabase.rpc("replace_quiz_questions", {
    p_quiz_id: quizId, p_questions: rows,
  });
  if (!rpcError) return;
  if (/QUIZ_LOCKED/.test(rpcError.message))
    throw new AppError("This quiz is locked, so its questions cannot change.", 409);
  if (!/replace_quiz_questions|PGRST202|function/.test(rpcError.message))
    throw new AppError(rpcError.message, 500);
  // Migration not applied yet: draft-only fallback (callers already gate).
  const { error: deleteError } = await supabase.from("quiz_questions").delete().eq("quiz_id", quizId);
  if (deleteError) throw new AppError(deleteError.message, 500);
  if (rows.length === 0) return;
  const { error } = await supabase.from("quiz_questions")
    .insert(rows.map((r) => ({ ...r, quiz_id: quizId })));
  if (error) throw new AppError(error.message, 500);
}

function publicQuizMeta(quiz: Record<string, any>, questionCount: number, totalMarks: number) {
  return {
    title: quiz.title,
    course_code: quiz.course_code,
    course_title: quiz.course_title,
    status: quiz.status,
    window_state: quizWindowState(quiz as any),
    opens_at: quiz.opens_at,
    start_window_minutes: quiz.start_window_minutes,
    duration_minutes: quiz.duration_minutes,
    question_count: questionCount,
    total_marks: totalMarks,
    revision_open: quizClosedForRevision(quiz as any),
  };
}

// ---------------------------------------------------------------- lecturer

/** POST /api/quiz/generate — AI draft questions from pasted lecture text.
 *  Groq first, Gemini backup; honest 503 when neither key is configured; never fakes output.
 *  Drafts are NOT saved: the lecturer reviews/edits/approves in the builder. */
quizRouter.post(
  "/generate",
  requireAuth,
  quizAiLimiter,
  aiAccountLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        workspace_id: z.string().uuid("Choose a workspace first."),
        lecture_text: z.string().trim().min(200, "Paste more of the lecture text so questions can come from it.").max(60_000),
        count: z.number().int().min(1).max(50).default(10),
      })
      .parse(req.body ?? {});
    await assertCanManageQuiz(req.owner!.id, body.workspace_id);
    try {
      const questions = await generateQuizQuestionsWithAi(body.lecture_text, body.count);
      recordEvent({ kind: "ai_generation", method: req.method, path: req.path, status: 200, message: `Generated ${questions.length} draft questions`, actorEmail: req.owner!.email, metadata: { count: questions.length } });
      res.json({ questions, ai_configured: true });
    } catch (err) {
      recordEvent({ kind: "ai_failure", method: req.method, path: req.path, status: 502, message: err instanceof Error ? err.message : "AI generation failed", actorEmail: req.owner!.email });
      throw err;
    }
  })
);

/** POST /api/quiz — create a draft quiz with its (reviewed) questions. */
quizRouter.post(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = quizInputSchema.parse(req.body ?? {});
    await assertCanManageQuiz(req.owner!.id, body.workspace_id);
    const { data: quiz, error } = await supabase
      .from("quizzes")
      .insert({
        workspace_id: body.workspace_id,
        created_by: req.owner!.id,
        title: body.title,
        course_code: body.course_code || null,
        course_title: body.course_title || null,
        start_window_minutes: body.start_window_minutes,
        duration_minutes: body.duration_minutes,
        opens_at: body.opens_at ?? null,
        status: "draft",
      })
      .select("*")
      .single();
    if (error) throw new AppError(error.message, 500);
    try {
      await replaceQuestions(quiz.id, body.questions);
    } catch (err) {
      await supabase.from("quizzes").delete().eq("id", quiz.id); // no half-created quiz
      throw err;
    }
    res.status(201).json({ quiz });
  })
);

/** GET /api/quiz?workspace_id= — lecturer's quizzes with attempt counts. */
quizRouter.get(
  "/",
  requireAuth,
  asyncHandler(async (req, res) => {
    const workspaceId = z.string().uuid().parse(req.query.workspace_id);
    await assertCanManageQuiz(req.owner!.id, workspaceId);
    const { data: quizzes, error } = await supabase
      .from("quizzes")
      .select("*")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false });
    if (error) throw new AppError(error.message, 500);
    const ids = (quizzes ?? []).map((q) => q.id);
    const counts = new Map<string, { questions: number; attempts: number; started: number; writing: number }>();
    if (ids.length > 0) {
      const [{ data: qs }, { data: as }] = await Promise.all([
        supabase.from("quiz_questions").select("quiz_id").in("quiz_id", ids),
        supabase.from("quiz_attempts").select("quiz_id, submitted_at").in("quiz_id", ids),
      ]);
      const blank = () => ({ questions: 0, attempts: 0, started: 0, writing: 0 });
      for (const row of qs ?? []) {
        const c = counts.get(row.quiz_id) ?? blank();
        c.questions++;
        counts.set(row.quiz_id, c);
      }
      for (const row of as ?? []) {
        const c = counts.get(row.quiz_id) ?? blank();
        c.started++;
        if (row.submitted_at) c.attempts++;
        else c.writing++;
        counts.set(row.quiz_id, c);
      }
    }
    res.json({
      quizzes: (quizzes ?? []).map((q) => ({
        ...q,
        question_count: counts.get(q.id)?.questions ?? 0,
        attempt_count: counts.get(q.id)?.attempts ?? 0,
        started_count: counts.get(q.id)?.started ?? 0,
        writing_count: counts.get(q.id)?.writing ?? 0,
        revision_open: quizClosedForRevision(q as any),
      })),
    });
  })
);

/** GET /api/quiz/:id — full quiz incl. answer key (lecturer only). */
quizRouter.get(
  "/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const quiz = await getManagedQuiz(req.owner!.id, req.params.id);
    const questions = await loadQuestions(quiz.id);
    res.json({ quiz, questions });
  })
);

/** PUT /api/quiz/:id — edit a DRAFT. Published quizzes are locked so the
 *  paper students saw can never change under their scores. */
quizRouter.put(
  "/:id",
  requireAuth,
  asyncHandler(async (req, res) => {
    const quiz = await getManagedQuiz(req.owner!.id, req.params.id);
    if (quiz.status !== "draft") {
      throw new AppError("This quiz is already published, so its questions are locked. Close it and create a new quiz to change questions.", 409);
    }
    const body = quizInputSchema.omit({ workspace_id: true }).parse(req.body ?? {});
    const { data: updated, error } = await supabase
      .from("quizzes")
      .update({
        title: body.title,
        course_code: body.course_code || null,
        course_title: body.course_title || null,
        start_window_minutes: body.start_window_minutes,
        duration_minutes: body.duration_minutes,
        opens_at: body.opens_at ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", quiz.id)
      .select("*")
      .single();
    if (error) throw new AppError(error.message, 500);
    await replaceQuestions(quiz.id, body.questions);
    res.json({ quiz: updated });
  })
);

/** POST /api/quiz/:id/publish — lecturer approval gate: every question in
 *  the draft was reviewed/edited by the lecturer in the builder; publishing
 *  is the explicit approve action. Creates the share slug. */
quizRouter.post(
  "/:id/publish",
  requireAuth,
  asyncHandler(async (req, res) => {
    const quiz = await getManagedQuiz(req.owner!.id, req.params.id);
    if (quiz.status === "published") return res.json({ quiz });
    if (quiz.status === "closed") throw new AppError("This quiz is closed. Create a new quiz to run it again.", 409);
    const questions = await loadQuestions(quiz.id);
    if (questions.length === 0) {
      throw new AppError("Add at least one question, review it, then publish.", 422);
    }
    const now = new Date();
    let lastError: { code?: string; message: string } | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = quiz.slug ?? buildFormSlug(quiz.course_code);
      const { data: updated, error } = await supabase
        .from("quizzes")
        .update({
          status: "published",
          slug,
          opens_at: quiz.opens_at ?? now.toISOString(),
          published_at: now.toISOString(),
          updated_at: now.toISOString(),
        })
        .eq("id", quiz.id)
        .select("*")
        .single();
      if (!error) return res.json({ quiz: updated });
      lastError = error;
      if (error.code !== "23505" || quiz.slug) break; // only slug collisions retry
    }
    throw new AppError(lastError?.message ?? "Could not publish the quiz.", 500);
  })
);

/** POST /api/quiz/:id/close — stop new starts; results stay readable. */
quizRouter.post(
  "/:id/close",
  requireAuth,
  asyncHandler(async (req, res) => {
    const quiz = await getManagedQuiz(req.owner!.id, req.params.id);
    const { data: updated, error } = await supabase
      .from("quizzes")
      .update({ status: "closed", closed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", quiz.id)
      .select("*")
      .single();
    if (error) throw new AppError(error.message, 500);
    res.json({ quiz: updated });
  })
);

async function loadResults(ownerId: string, quizId: string) {
  const quiz = await getManagedQuiz(ownerId, quizId);
  const attempts: any[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase
      .from("quiz_attempts")
      .select("id, registration_number, score, total_marks, tab_switches, started_at, submitted_at")
      .eq("quiz_id", quiz.id)
      .order("registration_number", { ascending: true }).order("id", { ascending: true })
      .range(offset, offset + 999);
    if (error) throw new AppError(error.message, 500);
    attempts.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const rows = attempts;
  return {
    quiz,
    monitor: {
      started: rows.length,
      writing: rows.filter((a) => !a.submitted_at).length,
      submitted: rows.filter((a) => a.submitted_at).length,
    },
    results: (attempts ?? []).map((a) => ({
      ...a,
      score: a.score === null ? null : Number(a.score),
      total_marks: a.total_marks === null ? null : Number(a.total_marks),
    })),
  };
}

/** GET /api/quiz/:id/results — class list with scores + integrity count. */
quizRouter.get(
  "/:id/results",
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await loadResults(req.owner!.id, req.params.id));
  })
);

/** GET /api/quiz/:id/results.csv — marks sheet export. */
quizRouter.get(
  "/:id/results.csv",
  requireAuth,
  asyncHandler(async (req, res) => {
    const { quiz, results } = await loadResults(req.owner!.id, req.params.id);
    const header = ["Registration number", "Score", "Total marks", "Tab switches", "Started at", "Submitted at"];
    const rows = results.map((r) => [
      r.registration_number,
      r.score ?? "",
      r.total_marks ?? "",
      r.tab_switches,
      r.started_at,
      r.submitted_at ?? "Not submitted",
    ]);
    const csv = stringify(neutralizeCsvRows([header, ...rows]));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="quiz-results-${quiz.slug ?? quiz.id}.csv"`);
    res.send("\uFEFF" + csv);
  })
);

// ----------------------------------------------------------------- student

async function getPublishedQuizBySlug(slug: string) {
  const { data: quiz, error } = await supabase.from("quizzes").select("*").eq("slug", slug).maybeSingle();
  if (error) throw new AppError(error.message, 500);
  if (!quiz || quiz.status === "draft") throw new AppError("We could not find that quiz link.", 404);
  const { data: ws } = await supabase.from("workspaces").select("deleted_at").eq("id", quiz.workspace_id).maybeSingle();
  if (ws?.deleted_at) throw new AppError("We could not find that quiz link.", 404);
  return quiz;
}

/** GET /api/quiz/public/:slug — quiz meta only, never questions or key. */
quizRouter.get(
  "/public/:slug",
  publicReadLimiter,
  asyncHandler(async (req, res) => {
    const quiz = await getPublishedQuizBySlug(req.params.slug);
    const questions = await loadQuestions(quiz.id);
    res.json({
      quiz: publicQuizMeta(quiz, questions.length, questions.reduce((s, q) => s + q.marks, 0)),
    });
  })
);

/** POST /api/quiz/public/:slug/start — one attempt per reg number.
 *  Returns the shuffled paper (no answer key) + attempt token. */
quizRouter.post(
  "/public/:slug/start",
  quizPublicLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        registration_number: z.string().trim().min(1, "Enter your registration number.").max(100),
      })
      .parse(req.body ?? {});
    const quiz = await getPublishedQuizBySlug(req.params.slug);
    const state = quizWindowState(quiz);
    if (state === "closed") throw new AppError("This quiz is closed.", 409);
    if (state === "not_open") throw new AppError("This quiz has not opened yet. Wait for your lecturer's start time.", 409);
    if (state === "start_window_closed") {
      throw new AppError("The start window for this quiz has closed. Speak to your lecturer.", 409);
    }
    const questions = await loadQuestions(quiz.id);
    if (questions.length === 0) throw new AppError("This quiz has no questions yet. Speak to your lecturer.", 409);
    const { paper, questionOrder, optionOrder } = buildStudentPaper(questions);
    const { token, tokenHash } = newAttemptToken();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + quiz.duration_minutes * 60_000);
    const { data: attempt, error } = await supabase
      .from("quiz_attempts")
      .insert({
        quiz_id: quiz.id,
        registration_number: body.registration_number.trim().toUpperCase(),
        registration_normalized: normalizeQuizRegistration(body.registration_number),
        token_hash: tokenHash,
        question_order: questionOrder,
        option_order: optionOrder,
        started_at: now.toISOString(),
        expires_at: expiresAt.toISOString(),
      })
      .select("id")
      .single();
    if (error) {
      if (error.code === "23505") {
        throw new AppError(
          "This registration number has already started this quiz. One attempt only — speak to your lecturer if this was not you.",
          409
        );
      }
      throw new AppError(error.message, 500);
    }
    res.status(201).json({
      attempt_id: attempt.id,
      token,
      questions: paper,
      started_at: now.toISOString(),
      expires_at: expiresAt.toISOString(),
      duration_minutes: quiz.duration_minutes,
      registration_number: body.registration_number.trim().toUpperCase(),
      quiz_title: quiz.title,
      server_now: now.toISOString(),
    });
  })
);

async function loadAttemptWithToken(attemptId: string, token: string) {
  const { data: attempt, error } = await supabase
    .from("quiz_attempts")
    .select("*")
    .eq("id", attemptId)
    .maybeSingle();
  if (error) throw new AppError(error.message, 500);
  if (!attempt || !attemptTokenMatches(token, attempt.token_hash)) {
    throw new AppError("We could not find that attempt.", 404);
  }
  return attempt;
}


/**
 * Grade + close an attempt exactly once. Used by manual submit, the
 * student's auto-submit when the timer ends, and resume-after-expiry
 * (phone was offline/closed at expiry): autosaved answers always grade,
 * so work done in time is never lost.
 */
async function finalizeAttempt(
  attempt: any,
  submittedAnswers: Array<{ question_id: string; selected_position: number | null }>,
  tabSwitches: number
) {
  const questions = await loadQuestions(attempt.quiz_id);
  const toGrade = answersToGradeAtSubmit(
    (attempt.saved_answers ?? {}) as Record<string, number | null>,
    submittedAnswers,
    attempt.expires_at
  );
  const { graded, score, totalMarks } = gradeAttempt(questions, attempt.option_order ?? {}, toGrade);
  await storeGradedAnswers(attempt.id, graded);
  const { error: updateError } = await supabase
    .from("quiz_attempts")
    .update({
      score,
      total_marks: totalMarks,
      tab_switches: Math.max(attempt.tab_switches, tabSwitches),
      submitted_at: new Date().toISOString(),
    })
    .eq("id", attempt.id)
    .is("submitted_at", null);
  if (updateError) throw new AppError(updateError.message, 500);
  return { score, totalMarks };
}

/**
 * Store one answer row per question, exactly once.
 * Normal path: upsert on the (attempt_id, question_id) unique index,
 * ignoring duplicates so a retry/concurrent submit is idempotent.
 * Live fallback: the pre-existing live quiz_answers table was missing
 * that unique index, so Postgres rejected the arbiter with 42P10 and
 * every student submit failed. Until
 * 20261213_quiz_answers_unique.sql is applied live, fall back to
 * reading stored answers and plain-inserting only the missing rows;
 * a 23505 race (index applied meanwhile, or a concurrent submit won)
 * re-reads and inserts whatever is still missing.
 */
async function storeGradedAnswers(
  attemptId: string,
  graded: Array<{ question_id: string; selected_index: number | null; is_correct: boolean; marks_awarded: number }>
) {
  const rows = graded.map((g) => ({ attempt_id: attemptId, ...g }));
  const { error } = await supabase
    .from("quiz_answers")
    .upsert(rows, { onConflict: "attempt_id,question_id", ignoreDuplicates: true });
  if (!error) return;
  if (!isMissingOnConflictTarget(error)) throw new AppError(error.message, 500);

  for (let pass = 0; pass < 3; pass++) {
    const { data: existing, error: readError } = await supabase
      .from("quiz_answers")
      .select("question_id")
      .eq("attempt_id", attemptId);
    if (readError) throw new AppError(readError.message, 500);
    const missing = missingGradedAnswers(rows, (existing ?? []).map((r) => r.question_id));
    if (missing.length === 0) return;
    const { error: insertError } = await supabase.from("quiz_answers").insert(missing);
    if (!insertError) return;
    if (insertError.code !== "23505") throw new AppError(insertError.message, 500);
    // Lost a race: loop re-reads and inserts only what is still missing.
  }
  throw new AppError("We could not save your answers. Please try again.", 500);
}

/** POST /api/quiz/public/attempt/resume — refresh-safe: same paper back. */
quizRouter.post(
  "/public/attempt/resume",
  quizPublicLimiter,
  asyncHandler(async (req, res) => {
    const body = z.object({ attempt_id: z.string().uuid(), token: z.string().min(1) }).parse(req.body ?? {});
    const attempt = await loadAttemptWithToken(body.attempt_id, body.token);
    const { data: quiz } = await supabase.from("quizzes").select("*").eq("id", attempt.quiz_id).maybeSingle();
    if (attempt.submitted_at) {
      return res.json({
        submitted: true,
        score: Number(attempt.score),
        total_marks: Number(attempt.total_marks),
        registration_number: attempt.registration_number,
        quiz_title: quiz?.title ?? "Quiz",
        revision_open: quiz ? quizClosedForRevision(quiz) : false,
      });
    }
    if (attemptTimeUp(attempt.expires_at)) {
      // Time finished while the student was away: autosaved answers
      // submit automatically, score shows, no work lost.
      const { score, totalMarks } = await finalizeAttempt(attempt, [], attempt.tab_switches);
      return res.json({
        submitted: true,
        auto_submitted: true,
        score,
        total_marks: totalMarks,
        registration_number: attempt.registration_number,
        quiz_title: quiz?.title ?? "Quiz",
        revision_open: quiz ? quizClosedForRevision(quiz) : false,
      });
    }
    const questions = await loadQuestions(attempt.quiz_id);
    res.json({
      submitted: false,
      questions: rebuildStudentPaper(questions, attempt.question_order ?? [], attempt.option_order ?? {}),
      saved_answers: attempt.saved_answers ?? {},
      registration_number: attempt.registration_number,
      quiz_title: quiz?.title ?? "Quiz",
      expires_at: attempt.expires_at,
      server_now: new Date().toISOString(),
    });
  })
);

/** POST /api/quiz/public/attempt/integrity — tab-switch log (count only
 *  ever grows; the lecturer sees it beside the score). */
quizRouter.post(
  "/public/attempt/integrity",
  quizPublicLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        attempt_id: z.string().uuid(),
        token: z.string().min(1),
        tab_switches: z.number().int().min(0).max(10000),
      })
      .parse(req.body ?? {});
    const attempt = await loadAttemptWithToken(body.attempt_id, body.token);
    if (!attempt.submitted_at && body.tab_switches > attempt.tab_switches) {
      await supabase.from("quiz_attempts").update({ tab_switches: body.tab_switches }).eq("id", attempt.id);
    }
    res.json({ ok: true });
  })
);

const answerInputSchema = z.object({
  question_id: z.string().uuid(),
  selected_position: z.number().int().min(0).max(3).nullable(),
});

/** POST /api/quiz/public/attempt/autosave — answers saved as the student
 *  writes, so a network cut or refresh resumes inside the same timer. */
quizRouter.post(
  "/public/attempt/autosave",
  quizPublicLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        attempt_id: z.string().uuid(),
        token: z.string().min(1),
        answers: z.array(answerInputSchema).max(200),
      })
      .parse(req.body ?? {});
    const attempt = await loadAttemptWithToken(body.attempt_id, body.token);
    if (attempt.submitted_at) return res.json({ ok: true, submitted: true });
    const { data: quizRow } = await supabase.from("quizzes").select("status").eq("id",attempt.quiz_id).maybeSingle();
    if (quizRow?.status === "closed") throw new AppError("This quiz is closed. Your saved answers will be graded.",409);
    if (Date.now() > new Date(attempt.expires_at).getTime() + 30_000) {
      throw new AppError("Time is up for this attempt. Speak to your lecturer.", 409);
    }
    const validIds = new Set((await loadQuestions(attempt.quiz_id)).map((q:any)=>q.id));
    const saved: Record<string, number | null> = { ...(attempt.saved_answers ?? {}) };
    for (const a of body.answers) if (validIds.has(a.question_id)) saved[a.question_id] = a.selected_position;
    const { error } = await supabase
      .from("quiz_attempts")
      .update({ saved_answers: saved })
      .eq("id", attempt.id)
      .is("submitted_at", null);
    if (error) throw new AppError(error.message, 500);
    res.json({ ok: true, server_now: new Date().toISOString() });
  })
);

/** POST /api/quiz/public/:slug/revision — printable revision sheet, ONLY
 *  after the quiz closes for everyone. Before close: score only, answers
 *  stay hidden so they cannot leak to classmates who have not started. */
quizRouter.post(
  "/public/:slug/revision",
  quizPublicLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        registration_number: z.string().trim().min(1).max(100),
        attempt_id: z.string().uuid().optional(),
        token: z.string().min(1).optional(),
      })
      .parse(req.body ?? {});
    const quiz = await getPublishedQuizBySlug(req.params.slug);
    if (!quizClosedForRevision(quiz)) {
      throw new AppError(
        "Answers open after the quiz closes for everyone. Your score is already saved.",
        409
      );
    }
    const { count: activeCount } = await supabase.from("quiz_attempts").select("id",{count:"exact",head:true})
      .eq("quiz_id",quiz.id).is("submitted_at",null).gt("expires_at",new Date(Date.now()-30000).toISOString());
    if ((activeCount ?? 0) > 0) throw new AppError("Answers open after every attempt time has finished.",409);
    let attempt: any = null;
    if (body.attempt_id && body.token) {
      attempt = await loadAttemptWithToken(body.attempt_id, body.token);
      if (attempt.quiz_id !== quiz.id) throw new AppError("We could not find that attempt.", 404);
      if (normalizeQuizRegistration(body.registration_number) !== attempt.registration_normalized) throw new AppError("No submitted attempt found for that registration number.",404);
    }
    if (!attempt || !attempt.submitted_at) {
      throw new AppError("No submitted attempt found for that registration number.", 404);
    }
    const questions = await loadQuestions(quiz.id);
    const { data: answers, error: answersError } = await supabase
      .from("quiz_answers")
      .select("question_id, selected_index, is_correct")
      .eq("attempt_id", attempt.id);
    if (answersError) throw new AppError(answersError.message, 500);
    const byQuestion = new Map((answers ?? []).map((a) => [a.question_id, a]));
    res.json({
      quiz_title: quiz.title,
      course_code: quiz.course_code,
      course_title: quiz.course_title,
      registration_number: attempt.registration_number,
      score: Number(attempt.score),
      total_marks: Number(attempt.total_marks),
      submitted_at: attempt.submitted_at,
      questions: questions.map((q) => ({
        question: q.question,
        question_type: q.question_type,
        difficulty: q.difficulty,
        options: q.options,
        correct_index: q.correct_index,
        explanation: q.explanation ?? null,
        source_ref: q.source_ref ?? null,
        selected_index: byQuestion.get(q.id)?.selected_index ?? null,
        is_correct: byQuestion.get(q.id)?.is_correct ?? false,
      })),
    });
  })
);

/** POST /api/quiz/public/attempt/submit — server grades, key never sent.
 *  30s grace past expiry for a slow network on the final tap; the server
 *  clock decides, changing the phone clock changes nothing. */
quizRouter.post(
  "/public/attempt/submit",
  quizPublicLimiter,
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        attempt_id: z.string().uuid(),
        token: z.string().min(1),
        tab_switches: z.number().int().min(0).max(10000).default(0),
        answers: z
          .array(
            z.object({
              question_id: z.string().uuid(),
              selected_position: z.number().int().min(0).max(3).nullable(),
            })
          )
          .max(200),
      })
      .parse(req.body ?? {});
    const attempt = await loadAttemptWithToken(body.attempt_id, body.token);
    if (attempt.submitted_at) {
      return res.json({ score: Number(attempt.score), total_marks: Number(attempt.total_marks), already_submitted: true });
    }
    const { data: quizRow } = await supabase.from("quizzes").select("status").eq("id",attempt.quiz_id).maybeSingle();
    const { score, totalMarks } = await finalizeAttempt(attempt, quizRow?.status === "closed" ? [] : body.answers, body.tab_switches);
    const { data: quiz } = await supabase.from("quizzes").select("*").eq("id", attempt.quiz_id).maybeSingle();
    res.json({
      score,
      total_marks: totalMarks,
      registration_number: attempt.registration_number,
      quiz_title: quiz?.title ?? "Quiz",
      revision_open: quiz ? quizClosedForRevision(quiz) : false,
    });
  })
);
