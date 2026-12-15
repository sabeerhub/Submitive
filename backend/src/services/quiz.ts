import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { AppError } from "../middleware/errorHandler.js";

/**
 * Quiz Generator rules (Sabeer's idea, 2026-12-13) — replaces Templates.
 *
 * Honest integrity model: a website cannot block screenshots on a student's
 * own phone, and Submitiv never claims it can. What the server DOES enforce:
 * one attempt per registration number, a start window and a duration judged
 * by the server clock, a different question/option order per student, the
 * answer key never leaves the server, and tab-switches are logged for the
 * lecturer. Harder to cheat, every attempt logged — never "impossible".
 */

export const quizQuestionInputSchema = z
  .object({
    question: z.string().trim().min(1, "Every question needs its question text.").max(2000),
    question_type: z.enum(["mcq", "true_false"]).default("mcq"),
    options: z.array(z.string().trim().min(1, "Every option needs text.").max(500)),
    correct_index: z.number().int().min(0).max(3),
    difficulty: z.enum(["easy", "medium", "hard"]).default("medium"),
    // Equal marks, no negative marking (Sabeer's decision): always 1.
    marks: z.literal(1).default(1),
    explanation: z.string().trim().max(2000).optional().nullable(),
    source_ref: z.string().trim().max(200).optional().nullable(),
    source: z.enum(["manual", "ai", "pasted"]).default("manual"),
  })
  .superRefine((q, ctx) => {
    const expected = q.question_type === "mcq" ? 4 : 2;
    if (q.options.length !== expected) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["options"],
        message:
          q.question_type === "mcq"
            ? "Every multiple-choice question needs exactly 4 options."
            : "Every True/False question needs exactly 2 options.",
      });
    }
    if (q.correct_index >= expected) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["correct_index"],
        message: "Mark which option is correct.",
      });
    }
  });

export type QuizQuestionInput = z.infer<typeof quizQuestionInputSchema>;

/** Reg numbers ignore case, spaces, dashes and slashes (same rule as tracking). */
export function normalizeQuizRegistration(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * Fisher–Yates with crypto randomness — EVERY student attempt gets its own
 * shuffled question order and shuffled options (MCQ and True/False alike),
 * so no two students can copy positions from each other. `randomBelow` is
 * injectable only so tests can prove two attempts differ deterministically;
 * production always uses crypto `randomInt`.
 */
export function shuffledIndices(
  length: number,
  randomBelow: (maxExclusive: number) => number = randomInt
): number[] {
  const arr = Array.from({ length }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export interface StoredQuestion {
  id: string;
  question: string;
  question_type: "mcq" | "true_false";
  options: string[];
  correct_index: number;
  difficulty: "easy" | "medium" | "hard";
  marks: number;
  explanation?: string | null;
  source_ref?: string | null;
  source?: string;
  position?: number;
}

/**
 * The paper one student sees: questions and options shuffled, correct_index
 * stripped. `optionOrder[questionId]` maps displayed position -> original
 * option index, stored server-side so grading matches the paper shown.
 */
export function buildStudentPaper(
  questions: StoredQuestion[],
  randomBelow: (maxExclusive: number) => number = randomInt
) {
  const questionOrder = shuffledIndices(questions.length, randomBelow).map((i) => questions[i].id);
  const byId = new Map(questions.map((q) => [q.id, q]));
  const optionOrder: Record<string, number[]> = {};
  const paper = questionOrder.map((id) => {
    const q = byId.get(id)!;
    const order = shuffledIndices(q.options.length, randomBelow);
    optionOrder[id] = order;
    return {
      id: q.id,
      question: q.question,
      question_type: q.question_type,
      difficulty: q.difficulty,
      options: order.map((i) => q.options[i]),
      marks: 1,
    };
  });
  return { paper, questionOrder, optionOrder };
}

/** Rebuild the same paper on resume, from the stored shuffle. */
export function rebuildStudentPaper(
  questions: StoredQuestion[],
  questionOrder: string[],
  optionOrder: Record<string, number[]>
) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  return questionOrder
    .filter((id) => byId.has(id))
    .map((id) => {
      const q = byId.get(id)!;
      const order = optionOrder[id] ?? q.options.map((_, i) => i);
      return {
        id: q.id,
        question: q.question,
        question_type: q.question_type,
        difficulty: q.difficulty,
        options: order.map((i) => q.options[i]),
        marks: 1,
      };
    });
}

export interface GradedAnswer {
  question_id: string;
  selected_index: number | null; // original option index, null = left blank
  is_correct: boolean;
  marks_awarded: number;
}

/**
 * Server grading. The student sends displayed positions; optionOrder turns
 * each back into the original option index before comparing with the key.
 * Unknown question ids are ignored; missing answers score zero.
 */
export function gradeAttempt(
  questions: StoredQuestion[],
  optionOrder: Record<string, number[]>,
  answers: Array<{ question_id: string; selected_position: number | null }>
): { graded: GradedAnswer[]; score: number; totalMarks: number } {
  const chosen = new Map(answers.map((a) => [a.question_id, a.selected_position]));
  let score = 0;
  let totalMarks = 0;
  const graded = questions.map((q) => {
    totalMarks += 1;
    const position = chosen.get(q.id) ?? null;
    const order = optionOrder[q.id] ?? q.options.map((_, i) => i);
    const selected =
      position !== null && position >= 0 && position < order.length ? order[position] : null;
    const isCorrect = selected !== null && selected === q.correct_index;
    const awarded = isCorrect ? 1 : 0;
    score += awarded;
    return { question_id: q.id, selected_index: selected, is_correct: isCorrect, marks_awarded: awarded };
  });
  return { graded, score, totalMarks };
}

/**
 * Postgres 42P10: an ON CONFLICT arbiter has no matching unique index.
 * Live Quizy hit this on quiz_answers (attempt_id, question_id): the
 * pre-existing live table never got the unique index because the
 * generator migration only raised a notice when index creation failed,
 * and the column-repair migration did not add it. The submit path uses
 * this to fall back to insert-missing-only until the unique-index
 * migration is applied live.
 */
export function isMissingOnConflictTarget(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "42P10" || /no unique or exclusion constraint matching the ON CONFLICT/i.test(error.message ?? "");
}

/** Rows from `graded` whose question has no stored answer yet. */
export function missingGradedAnswers<T extends { question_id: string }>(
  graded: T[],
  existingQuestionIds: Iterable<string>
): T[] {
  const existing = new Set(existingQuestionIds);
  return graded.filter((g) => !existing.has(g.question_id));
}

/** Grace after the timer ends for a slow final tap / autosave to land. */
export const ATTEMPT_GRACE_MS = 30_000;

export function attemptTimeUp(expiresAt: string, now: Date = new Date()): boolean {
  return now.getTime() > new Date(expiresAt).getTime() + ATTEMPT_GRACE_MS;
}

/**
 * Which answers get graded when an attempt is submitted.
 * Inside time (incl. grace): autosaved answers merged with the final tap.
 * After time: ONLY the autosaved answers — work done in time is never lost,
 * and answers sent late cannot change the score.
 */
export function answersToGradeAtSubmit(
  saved: Record<string, number | null>,
  submitted: Array<{ question_id: string; selected_position: number | null }>,
  expiresAt: string,
  now: Date = new Date()
): Array<{ question_id: string; selected_position: number | null }> {
  const merged = new Map<string, number | null>(Object.entries(saved));
  if (!attemptTimeUp(expiresAt, now)) {
    for (const a of submitted) merged.set(a.question_id, a.selected_position);
  }
  return [...merged.entries()].map(([question_id, selected_position]) => ({
    question_id,
    selected_position,
  }));
}

export type QuizWindowState = "draft" | "not_open" | "open" | "start_window_closed" | "closed";

/** Where a quiz sits right now, judged only by the server clock. */
export function quizWindowState(
  quiz: { status: string; opens_at: string | null; start_window_minutes: number },
  now: Date = new Date()
): QuizWindowState {
  if (quiz.status === "draft") return "draft";
  if (quiz.status === "closed") return "closed";
  if (!quiz.opens_at) return "open";
  const opens = new Date(quiz.opens_at).getTime();
  if (now.getTime() < opens) return "not_open";
  if (now.getTime() > opens + quiz.start_window_minutes * 60_000) return "start_window_closed";
  return "open";
}

/**
 * Answers/explanations unlock only when the quiz is closed for EVERYONE:
 * lecturer closed it, or start window + full duration have both passed.
 * Before that a submitted student sees score only, so answers cannot leak
 * to classmates who have not started.
 */
export function quizClosedForRevision(
  quiz: {
    status: string;
    opens_at: string | null;
    start_window_minutes: number;
    duration_minutes: number;
  },
  now: Date = new Date()
): boolean {
  if (quiz.status === "closed") return true;
  if (quiz.status !== "published" || !quiz.opens_at) return false;
  const closesAt =
    new Date(quiz.opens_at).getTime() +
    (quiz.start_window_minutes + quiz.duration_minutes) * 60_000;
  return now.getTime() >= closesAt;
}

/** Attempt token: shown to the student once, only its hash is stored. */
export function newAttemptToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashAttemptToken(token) };
}

export function hashAttemptToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function attemptTokenMatches(token: string, tokenHash: string): boolean {
  const a = Buffer.from(hashAttemptToken(token));
  const b = Buffer.from(tokenHash);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * AI draft generation: Groq first, Gemini as free-tier backup. Honest by
 * design: with neither key on the server this throws 503 "AI is not
 * configured" — it never invents questions and calls them AI. Whatever a
 * model returns is validated question-by-question; invalid items are
 * dropped, and the lecturer must still review/edit/approve every question
 * before publishing (enforced in the UI flow and by draft status).
 * The provider used is logged server-side only; the lecturer UI is
 * provider-agnostic.
 */
const QUIZ_AI_SYSTEM_PROMPT =
  "You write university quiz questions strictly from the lecture text given. " +
  'Reply with JSON only: {"questions":[{"question":"...","question_type":"mcq","options":["a","b","c","d"],"correct_index":0,"difficulty":"easy","explanation":"why the answer is correct","source_ref":"slide/page or heading it came from"}]}. ' +
  "Mix multiple-choice (question_type mcq, exactly 4 options, one clearly correct, plausible wrong options of similar length, no 'all of the above', no trick wording) " +
  "with True/False (question_type true_false, options exactly [\"True\",\"False\"], one clear statement). " +
  "Difficulty mix about 50% easy, 35% medium, 15% hard; every question equal marks. " +
  "Each question needs a short explanation and source_ref naming the slide, page or heading in the text it came from. " +
  "No questions the text cannot answer.";

function parseAiQuestions(content: string, count: number): QuizQuestionInput[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new AppError("The AI returned an unreadable draft. Try again, or add questions manually.", 502);
  }
  const rawList = (parsed as { questions?: unknown[] })?.questions;
  if (!Array.isArray(rawList)) {
    throw new AppError("The AI returned an unreadable draft. Try again, or add questions manually.", 502);
  }
  const questions: QuizQuestionInput[] = [];
  for (const raw of rawList.slice(0, count)) {
    const checked = quizQuestionInputSchema.safeParse({ ...(raw as object), marks: 1, source: "ai" });
    if (checked.success) questions.push(checked.data);
  }
  if (questions.length === 0) {
    throw new AppError("The AI draft had no usable questions. Try again, or add questions manually.", 502);
  }
  return questions;
}

async function generateWithGroq(
  apiKey: string,
  lectureText: string,
  count: number,
  fetchFn: typeof fetch
): Promise<QuizQuestionInput[]> {
  const model = process.env.GROQ_MODEL ?? "llama-3.3-70b-versatile";
  let res: Response;
  try {
    res = await fetchFn("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({
        model,
        temperature: 0.4,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: QUIZ_AI_SYSTEM_PROMPT },
          {
            role: "user",
            content: `Write ${count} questions from this lecture text:\n\n${lectureText.slice(0, 30_000)}`,
          },
        ],
      }),
    });
  } catch {
    throw new AppError("The AI service could not be reached. Try again, or add questions manually.", 502);
  }
  if (!res.ok) {
    throw new AppError("The AI service refused the request. Try again, or add questions manually.", 502);
  }
  const body = (await res.json().catch(() => null)) as {
    choices?: Array<{ message?: { content?: string } }>;
  } | null;
  const content = body?.choices?.[0]?.message?.content;
  if (!content) throw new AppError("The AI returned nothing usable. Try again, or add questions manually.", 502);
  return parseAiQuestions(content, count);
}

async function generateWithGemini(
  apiKey: string,
  lectureText: string,
  count: number,
  fetchFn: typeof fetch
): Promise<QuizQuestionInput[]> {
  const model = process.env.GEMINI_MODEL ?? "gemini-3.8-flash";
  let res: Response;
  try {
    res = await fetchFn(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        signal: AbortSignal.timeout(60_000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: QUIZ_AI_SYSTEM_PROMPT }] },
          contents: [
            {
              role: "user",
              parts: [
                { text: `Write ${count} questions from this lecture text:\n\n${lectureText.slice(0, 30_000)}` },
              ],
            },
          ],
          generationConfig: { temperature: 0.4, responseMimeType: "application/json" },
        }),
      }
    );
  } catch {
    throw new AppError("The AI service could not be reached. Try again, or add questions manually.", 502);
  }
  if (!res.ok) {
    throw new AppError("The AI service refused the request. Try again, or add questions manually.", 502);
  }
  const body = (await res.json().catch(() => null)) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  } | null;
  const content = body?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text ?? "")
    .join("");
  if (!content) throw new AppError("The AI returned nothing usable. Try again, or add questions manually.", 502);
  return parseAiQuestions(content, count);
}

export async function generateQuizQuestionsWithAi(
  lectureText: string,
  count: number,
  fetchFn: typeof fetch = fetch
): Promise<QuizQuestionInput[]> {
  // Difficulty mix, equal marks: ~50% easy, 35% medium, 15% hard.
  const providers: Array<{
    name: string;
    run: () => Promise<QuizQuestionInput[]>;
  }> = [];
  if (process.env.GROQ_API_KEY) {
    const apiKey = process.env.GROQ_API_KEY;
    providers.push({ name: "groq", run: () => generateWithGroq(apiKey, lectureText, count, fetchFn) });
  }
  if (process.env.GEMINI_API_KEY) {
    const apiKey = process.env.GEMINI_API_KEY;
    providers.push({ name: "gemini", run: () => generateWithGemini(apiKey, lectureText, count, fetchFn) });
  }
  if (providers.length === 0) {
    throw new AppError(
      "AI generation is not configured on this server yet. Add questions manually, or paste them in the numbered format.",
      503
    );
  }
  let lastError: unknown;
  for (const provider of providers) {
    try {
      const questions = await provider.run();
      console.info(`[quiz-ai] generated ${questions.length} draft questions via ${provider.name}`);
      return questions;
    } catch (error) {
      lastError = error;
      console.warn(`[quiz-ai] provider ${provider.name} failed; trying next provider if configured`);
    }
  }
  throw lastError instanceof AppError
    ? lastError
    : new AppError("The AI service could not be reached. Try again, or add questions manually.", 502);
}
