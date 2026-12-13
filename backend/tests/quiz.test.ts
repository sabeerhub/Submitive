import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  buildStudentPaper,
  gradeAttempt,
  quizWindowState,
  normalizeQuizRegistration,
  newAttemptToken,
  attemptTokenMatches,
  generateQuizQuestionsWithAi,
  quizClosedForRevision,
  answersToGradeAtSubmit,
  attemptTimeUp,
  isMissingOnConflictTarget,
  missingGradedAnswers,
  quizQuestionInputSchema,
  type StoredQuestion,
} from "../src/services/quiz.js";

const QUESTIONS: StoredQuestion[] = [
  { id: "q1", question: "2+2?", question_type: "mcq", options: ["3", "4", "5", "6"], correct_index: 1, difficulty: "easy", marks: 1 },
  { id: "q2", question: "Abuja is Nigeria's capital.", question_type: "true_false", options: ["True", "False"], correct_index: 0, difficulty: "easy", marks: 1 },
];

describe("quiz student paper", () => {
  it("never sends the answer key and shuffles options", () => {
    const { paper, optionOrder } = buildStudentPaper(QUESTIONS);
    expect(paper).toHaveLength(2);
    for (const q of paper) {
      expect(q).not.toHaveProperty("correct_index");
      expect(q).not.toHaveProperty("explanation");
      expect([...optionOrder[q.id]].sort()).toEqual(q.options.map((_, i) => i));
    }
  });

  it("grades displayed positions back through the shuffle", () => {
    const { paper, optionOrder } = buildStudentPaper(QUESTIONS);
    // Student picks the displayed position of the correct option for q1,
    // and a wrong one for q2.
    const q1CorrectPos = optionOrder["q1"].indexOf(1);
    const q2WrongPos = optionOrder["q2"].indexOf(1);
    const { score, totalMarks, graded } = gradeAttempt(QUESTIONS, optionOrder, [
      { question_id: "q1", selected_position: q1CorrectPos },
      { question_id: "q2", selected_position: q2WrongPos },
    ]);
    expect(paper).toHaveLength(2);
    // Equal marks: 1 per question, no negative marking.
    expect(score).toBe(1);
    expect(totalMarks).toBe(2);
    expect(graded.find((g) => g.question_id === "q1")?.is_correct).toBe(true);
    expect(graded.find((g) => g.question_id === "q2")?.selected_index).toBe(1);
  });

  it("shuffles for ALL students: two attempts differ in question and option order, grading still correct", () => {
    // 10 questions: 8 MCQ + 2 True/False, like a real class quiz.
    const many: StoredQuestion[] = [
      ...Array.from({ length: 8 }, (_, i) => ({
        id: `m${i}`,
        question: `MCQ ${i}?`,
        question_type: "mcq" as const,
        options: [`a${i}`, `b${i}`, `c${i}`, `d${i}`],
        correct_index: i % 4,
        difficulty: "medium" as const,
        marks: 1,
      })),
      { id: "t1", question: "Sky is blue.", question_type: "true_false", options: ["True", "False"], correct_index: 0, difficulty: "easy", marks: 1 },
      { id: "t2", question: "Ice is hot.", question_type: "true_false", options: ["True", "False"], correct_index: 1, difficulty: "easy", marks: 1 },
    ];
    // Seeded RNG so the proof is deterministic, not luck.
    const seeded = (seed: number) => {
      let state = seed;
      return (max: number) => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state % max;
      };
    };
    const studentA = buildStudentPaper(many, seeded(42));
    const studentB = buildStudentPaper(many, seeded(987654));

    // Different question order for the two students…
    expect(studentA.questionOrder).not.toEqual(studentB.questionOrder);
    // …and different MCQ option order somewhere (positions can't be copied).
    const optionOrdersDiffer = many
      .filter((q) => q.question_type === "mcq")
      .some((q) => studentA.optionOrder[q.id].join() !== studentB.optionOrder[q.id].join());
    expect(optionOrdersDiffer).toBe(true);

    for (const student of [studentA, studentB]) {
      // Every paper is a true permutation: all questions, all options, once.
      expect([...student.questionOrder].sort()).toEqual(many.map((q) => q.id).sort());
      for (const q of many) {
        expect([...student.optionOrder[q.id]].sort()).toEqual(q.options.map((_, i) => i));
        const shown = student.paper.find((p) => p.id === q.id)!;
        expect([...shown.options].sort()).toEqual([...q.options].sort());
        expect(shown).not.toHaveProperty("correct_index");
      }
      // True/False options are shuffled too, still exactly True + False.
      for (const id of ["t1", "t2"]) {
        expect([...student.paper.find((p) => p.id === id)!.options].sort()).toEqual(["False", "True"]);
      }
      // Grading maps displayed positions back correctly for BOTH shuffles:
      // picking the correct displayed option every time scores full marks.
      const allCorrect = many.map((q) => ({
        question_id: q.id,
        selected_position: student.optionOrder[q.id].indexOf(q.correct_index),
      }));
      expect(gradeAttempt(many, student.optionOrder, allCorrect).score).toBe(many.length);
      // Picking a wrong displayed option every time scores zero.
      const allWrong = many.map((q) => ({
        question_id: q.id,
        selected_position: student.optionOrder[q.id].findIndex((o) => o !== q.correct_index),
      }));
      expect(gradeAttempt(many, student.optionOrder, allWrong).score).toBe(0);
    }
  });

  it("blank and unknown answers score zero, never crash", () => {
    const { score } = gradeAttempt(QUESTIONS, {}, [
      { question_id: "nope", selected_position: 0 },
    ]);
    expect(score).toBe(0);
  });
});

describe("quiz window (server clock)", () => {
  const opens = new Date("2026-12-13T10:00:00Z");
  const quiz = { status: "published", opens_at: opens.toISOString(), start_window_minutes: 10 };
  it("not open before opens_at", () => {
    expect(quizWindowState(quiz, new Date("2026-12-13T09:59:00Z"))).toBe("not_open");
  });
  it("open inside the start window", () => {
    expect(quizWindowState(quiz, new Date("2026-12-13T10:09:00Z"))).toBe("open");
  });
  it("start window closed after it", () => {
    expect(quizWindowState(quiz, new Date("2026-12-13T10:11:00Z"))).toBe("start_window_closed");
  });
  it("draft and closed win over times", () => {
    expect(quizWindowState({ ...quiz, status: "draft" }, opens)).toBe("draft");
    expect(quizWindowState({ ...quiz, status: "closed" }, opens)).toBe("closed");
  });
});

describe("quiz identity + token", () => {
  it("normalizes reg numbers like tracking does", () => {
    expect(normalizeQuizRegistration(" fud/it/2023 001 ")).toBe("FUDIT2023001");
  });
  it("attempt token matches only itself", () => {
    const { token, tokenHash } = newAttemptToken();
    expect(attemptTokenMatches(token, tokenHash)).toBe(true);
    expect(attemptTokenMatches("wrong", tokenHash)).toBe(false);
  });
});

describe("quiz AI generation honesty", () => {
  afterEach(() => {
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    vi.restoreAllMocks();
  });

  it("503s honestly when both AI keys are absent — never fakes questions", async () => {
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    const fetchFn = vi.fn();
    await expect(
      generateQuizQuestionsWithAi("lecture ".repeat(50), 5, fetchFn as any)
    ).rejects.toMatchObject({ statusCode: 503 });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("validates model output and drops malformed questions", async () => {
    process.env.GROQ_API_KEY = "test-key-not-real";
    const fetchFn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  questions: [
                    { question: "Q?", question_type: "mcq", options: ["a", "b", "c", "d"], correct_index: 0, difficulty: "easy", explanation: "Because.", source_ref: "Slide 1" },
                    { question: "Sky is blue.", question_type: "true_false", options: ["True", "False"], correct_index: 0, difficulty: "easy" },
                    { question: "Broken", options: ["only"], correct_index: 9 },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200 }
      )
    );
    const questions = await generateQuizQuestionsWithAi("lecture ".repeat(50), 5, fetchFn as any);
    expect(questions).toHaveLength(2);
    expect(questions[0].source).toBe("ai");
    expect(questions[1].question_type).toBe("true_false");
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(fetchFn.mock.calls[0][0])).toContain("api.groq.com");
  });

  it("falls back to Gemini when Groq is rate-limited (429)", async () => {
    process.env.GROQ_API_KEY = "test-key-not-real";
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const geminiBody = {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  questions: [
                    { question: "2+2?", question_type: "mcq", options: ["3", "4", "5", "6"], correct_index: 1, difficulty: "easy", explanation: "Basic addition.", source_ref: "Slide 1" },
                  ],
                }),
              },
            ],
          },
        },
      ],
    };
    const fetchFn = vi.fn(async (url: string) =>
      String(url).includes("api.groq.com")
        ? new Response(JSON.stringify({ error: "rate limited" }), { status: 429 })
        : new Response(JSON.stringify(geminiBody), { status: 200 })
    );
    const questions = await generateQuizQuestionsWithAi("lecture ".repeat(50), 5, fetchFn as any);
    expect(questions).toHaveLength(1);
    expect(questions[0].source).toBe("ai");
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(String(fetchFn.mock.calls[0][0])).toContain("api.groq.com");
    expect(String(fetchFn.mock.calls[1][0])).toContain("generativelanguage.googleapis.com");
    expect(String(fetchFn.mock.calls[1][0])).toContain(":generateContent");
  });

  it("uses Gemini alone when only its key is configured", async () => {
    delete process.env.GROQ_API_KEY;
    process.env.GEMINI_API_KEY = "test-key-not-real";
    const fetchFn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      questions: [
                        { question: "Sky is blue.", question_type: "true_false", options: ["True", "False"], correct_index: 0, difficulty: "easy" },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      )
    );
    const questions = await generateQuizQuestionsWithAi("lecture ".repeat(50), 5, fetchFn as any);
    expect(questions).toHaveLength(1);
    expect(String(fetchFn.mock.calls[0][0])).toContain("generativelanguage.googleapis.com");
  });
});

describe("quiz migration contract", () => {
  const sql = readFileSync(new URL("../../database/migrations/20261213_quiz_generator.sql", import.meta.url), "utf8");
  it("creates the four tables re-runnably", () => {
    for (const t of ["quizzes", "quiz_questions", "quiz_attempts", "quiz_answers"]) {
      expect(sql).toContain(`create table if not exists ${t}`);
    }
  });
  it("one attempt per reg number is a database constraint", () => {
    expect(sql).toContain("unique (quiz_id, registration_normalized)");
  });
  it("correct_index is constrained to the 4 options", () => {
    expect(sql).toContain("correct_index between 0 and 3");
  });
  it("MCQ + True/False only, equal marks, reg number only", () => {
    expect(sql).toContain("question_type in ('mcq', 'true_false')");
    expect(sql).toContain("check (marks = 1)");
    expect(sql).not.toContain("student_name");
    expect(sql).toContain("saved_answers");
  });
});

describe("quiz question schema + revision gate", () => {
  it("accepts MCQ and True/False, rejects wrong option counts", () => {
    expect(quizQuestionInputSchema.safeParse({ question: "Q?", options: ["a","b","c","d"], correct_index: 0 }).success).toBe(true);
    expect(quizQuestionInputSchema.safeParse({ question: "S.", question_type: "true_false", options: ["True","False"], correct_index: 1 }).success).toBe(true);
    expect(quizQuestionInputSchema.safeParse({ question: "S.", question_type: "true_false", options: ["a","b","c","d"], correct_index: 0 }).success).toBe(false);
    expect(quizQuestionInputSchema.safeParse({ question: "Q?", options: ["a","b"], correct_index: 0 }).success).toBe(false);
  });
  it("answers unlock only after close for everyone", () => {
    const quiz = { status: "published", opens_at: "2026-12-13T10:00:00Z", start_window_minutes: 10, duration_minutes: 20 };
    expect(quizClosedForRevision(quiz, new Date("2026-12-13T10:29:00Z"))).toBe(false);
    expect(quizClosedForRevision(quiz, new Date("2026-12-13T10:30:00Z"))).toBe(true);
    expect(quizClosedForRevision({ ...quiz, status: "closed" }, new Date("2026-12-13T10:01:00Z"))).toBe(true);
  });
});

describe("quiz time-up auto-submit", () => {
  const expires = "2026-12-13T01:00:00.000Z";
  it("inside time, final answers merge over autosaved", () => {
    const out = answersToGradeAtSubmit(
      { q1: 0 },
      [{ question_id: "q1", selected_position: 1 }],
      expires,
      new Date("2026-12-13T00:59:00.000Z")
    );
    expect(out).toEqual([{ question_id: "q1", selected_position: 1 }]);
  });
  it("after time, only autosaved answers grade — work is not lost, late answers ignored", () => {
    const out = answersToGradeAtSubmit(
      { q1: 0, q2: 1 },
      [{ question_id: "q1", selected_position: 1 }],
      expires,
      new Date("2026-12-13T01:05:00.000Z")
    );
    expect(out).toEqual([
      { question_id: "q1", selected_position: 0 },
      { question_id: "q2", selected_position: 1 },
    ]);
    expect(attemptTimeUp(expires, new Date("2026-12-13T01:05:00.000Z"))).toBe(true);
    expect(attemptTimeUp(expires, new Date("2026-12-13T01:00:20.000Z"))).toBe(false);
  });
});

describe("quiz answer store ON CONFLICT fallback (live 42P10)", () => {
  it("recognizes the missing unique-index arbiter error only", () => {
    expect(isMissingOnConflictTarget({ code: "42P10", message: "there is no unique or exclusion constraint matching the ON CONFLICT specification" })).toBe(true);
    expect(isMissingOnConflictTarget({ message: "there is no unique or exclusion constraint matching the ON CONFLICT specification" })).toBe(true);
    expect(isMissingOnConflictTarget({ code: "23505", message: "duplicate key value violates unique constraint" })).toBe(false);
    expect(isMissingOnConflictTarget(null)).toBe(false);
    expect(isMissingOnConflictTarget(undefined)).toBe(false);
  });
  it("fallback inserts only answers not already stored", () => {
    const graded = [
      { question_id: "q1", selected_index: 1, is_correct: true, marks_awarded: 1 },
      { question_id: "q2", selected_index: 0, is_correct: false, marks_awarded: 0 },
    ];
    expect(missingGradedAnswers(graded, [])).toEqual(graded);
    expect(missingGradedAnswers(graded, ["q1"])).toEqual([graded[1]]);
    expect(missingGradedAnswers(graded, ["q1", "q2"])).toEqual([]);
  });
  it("submit route falls back instead of failing the student", () => {
    const route = readFileSync(new URL("../src/routes/quiz.ts", import.meta.url), "utf8");
    expect(route).toContain('onConflict: "attempt_id,question_id"');
    expect(route).toContain("isMissingOnConflictTarget(error)");
    expect(route).toContain("missingGradedAnswers(rows");
  });
});
