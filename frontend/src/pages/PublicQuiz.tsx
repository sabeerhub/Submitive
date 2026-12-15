import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Check, ChevronLeft, Printer } from "lucide-react";
import { api } from "../lib/api.js";
import { ApiError } from "../lib/errors.js";
import { Button } from "../components/ui/Button.js";
import { TextField } from "../components/ui/TextField.js";
import { Wordmark } from "../components/ui/Wordmark.js";
import { StatePage } from "../components/StatePage.js";

/**
 * Quizy student page — no account, registration number only, one attempt.
 * One question at a time, shuffled per student, reg-number watermark,
 * server timer, autosave, tab-switches logged. Score shows immediately;
 * answers/explanations unlock only after the quiz closes for everyone,
 * when the printable revision sheet opens. A website cannot block
 * screenshots — Quizy never claims it can.
 */

interface QuizMeta {
  title: string;
  course_code: string | null;
  course_title: string | null;
  status: string;
  window_state: "draft" | "not_open" | "open" | "start_window_closed" | "closed";
  opens_at: string | null;
  start_window_minutes: number;
  duration_minutes: number;
  question_count: number;
  total_marks: number;
  revision_open: boolean;
}

interface PaperQuestion {
  id: string;
  question: string;
  question_type: "mcq" | "true_false";
  difficulty: "easy" | "medium" | "hard";
  options: string[];
  marks: number;
}

interface RevisionQuestion {
  question: string;
  question_type: "mcq" | "true_false";
  difficulty: string;
  options: string[];
  correct_index: number;
  explanation: string | null;
  source_ref: string | null;
  selected_index: number | null;
  is_correct: boolean;
}

interface Revision {
  quiz_title: string;
  course_code: string | null;
  course_title: string | null;
  registration_number: string;
  score: number;
  total_marks: number;
  submitted_at: string;
  questions: RevisionQuestion[];
}

type Phase =
  | "loading"
  | "not_found"
  | "entry"
  | "writing"
  | "submitted"
  | "already"
  | "revision"
  | "error";

const storageKey = (slug: string) => `quizy-attempt-${slug}`;

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function PublicQuiz() {
  const { slug = "" } = useParams();
  const [phase, setPhase] = useState<Phase>("loading");
  const [meta, setMeta] = useState<QuizMeta | null>(null);
  const [reg, setReg] = useState("");
  const [entryError, setEntryError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [questions, setQuestions] = useState<PaperQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [index, setIndex] = useState(0);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const [serverOffset, setServerOffset] = useState(0);
  const [score, setScore] = useState<{ score: number; total: number } | null>(null);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [revision, setRevision] = useState<Revision | null>(null);
  const tabSwitches = useRef(0);
  const submittedRef = useRef(false);

  const syncClock = (serverNow?: string) => {
    if (serverNow) setServerOffset(new Date(serverNow).getTime() - Date.now());
  };

  const loadMeta = useCallback(async () => {
    try {
      const res = await api.get<{ quiz: QuizMeta }>(`/quiz/public/${slug}`);
      setMeta(res.quiz);
      setRevisionOpen(res.quiz.revision_open);
      return res.quiz;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) setPhase("not_found");
      else setPhase("error");
      return null;
    }
  }, [slug]);

  // Entry: meta first, then resume a stored attempt if this phone has one.
  useEffect(() => {
    (async () => {
      const quiz = await loadMeta();
      if (!quiz) return;
      const saved = sessionStorage.getItem(storageKey(slug));
      if (saved) {
        try {
          const { attempt_id, token: savedToken, registration_number } = JSON.parse(saved);
          const res = await api.post<any>("/quiz/public/attempt/resume", {
            attempt_id,
            token: savedToken,
          });
          syncClock(res.server_now);
          setAttemptId(attempt_id);
          setToken(savedToken);
          setReg(registration_number ?? res.registration_number ?? "");
          if (res.submitted) {
            submittedRef.current = true;
            setScore({ score: res.score, total: res.total_marks });
            setRevisionOpen(Boolean(res.revision_open));
            setPhase("submitted");
            return;
          }
          setQuestions(res.questions);
          setAnswers(res.saved_answers ?? {});
          setExpiresAt(new Date(res.expires_at).getTime());
          setPhase("writing");
          return;
        } catch {
          sessionStorage.removeItem(storageKey(slug));
        }
      }
      setPhase("entry");
    })();
  }, [slug, loadMeta]);

  // Timer tick (display only — the server decides expiry).
  useEffect(() => {
    if (phase !== "writing") return;
    const timer = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(timer);
  }, [phase]);

  const remainingMs = expiresAt ? expiresAt - (nowMs + serverOffset) : null;

  const submit = useCallback(async () => {
    if (!attemptId || !token || submittedRef.current) return;
    submittedRef.current = true;
    setBusy(true);
    try {
      const res = await api.post<any>("/quiz/public/attempt/submit", {
        attempt_id: attemptId,
        token,
        tab_switches: tabSwitches.current,
        answers: questions.map((q) => ({
          question_id: q.id,
          selected_position: answers[q.id] ?? null,
        })),
      });
      setScore({ score: res.score, total: res.total_marks });
      setRevisionOpen(Boolean(res.revision_open));
      setPhase("submitted");
    } catch (err) {
      submittedRef.current = false;
      setEntryError(err instanceof Error ? err.message : "Could not submit. Check your connection, then try again.");
    } finally {
      setBusy(false);
    }
  }, [attemptId, token, questions, answers]);

  // Auto-submit at expiry (server grace covers a slow final tap).
  useEffect(() => {
    if (phase === "writing" && remainingMs !== null && remainingMs <= 0) void submit();
  }, [phase, remainingMs, submit]);

  // Tab-switch integrity log.
  useEffect(() => {
    if (phase !== "writing") return;
    const onVisibility = () => {
      if (document.visibilityState === "hidden" && !submittedRef.current) {
        tabSwitches.current += 1;
        if (attemptId && token) {
          void api
            .post("/quiz/public/attempt/integrity", {
              attempt_id: attemptId,
              token,
              tab_switches: tabSwitches.current,
            })
            .catch(() => {});
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [phase, attemptId, token]);

  const choose = (questionId: string, position: number) => {
    const next = { ...answers, [questionId]: position };
    setAnswers(next);
    if (attemptId && token) {
      void api
        .post("/quiz/public/attempt/autosave", {
          attempt_id: attemptId,
          token,
          answers: [{ question_id: questionId, selected_position: position }],
        })
        .catch(() => {}); // kept locally; submit sends everything again
    }
  };

  const start = async () => {
    if (!reg.trim()) {
      setEntryError("Enter your registration number.");
      return;
    }
    setBusy(true);
    setEntryError(null);
    try {
      const res = await api.post<any>(`/quiz/public/${slug}/start`, {
        registration_number: reg.trim(),
      });
      syncClock(res.server_now);
      setAttemptId(res.attempt_id);
      setToken(res.token);
      setQuestions(res.questions);
      setAnswers({});
      setIndex(0);
      setExpiresAt(new Date(res.expires_at).getTime());
      sessionStorage.setItem(
        storageKey(slug),
        JSON.stringify({
          attempt_id: res.attempt_id,
          token: res.token,
          registration_number: res.registration_number,
        })
      );
      setPhase("writing");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not start the quiz.";
      if (message.includes("already started")) setPhase("already");
      else setEntryError(message);
    } finally {
      setBusy(false);
    }
  };

  const openRevision = async () => {
    setBusy(true);
    setEntryError(null);
    try {
      const res = await api.post<Revision>(`/quiz/public/${slug}/revision`, {
        registration_number: reg.trim(),
        ...(attemptId && token ? { attempt_id: attemptId, token } : {}),
      });
      setRevision(res);
      setPhase("revision");
    } catch (err) {
      setEntryError(err instanceof Error ? err.message : "Revision is not open yet.");
      void loadMeta();
    } finally {
      setBusy(false);
    }
  };

  // Same public shell as PublicSubmission: bg-paper, max-w-2xl, white
  // rounded-card shadow-md card, wordmark header, text-2xl font-display H1.
  const shell = (children: React.ReactNode) => (
    <div className="min-h-screen bg-paper py-12 px-4 print:py-0 print:bg-white">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-center gap-2 mb-6 print:hidden">
          <Link to="/" aria-label="Submitiv home" className="min-h-[44px] flex items-center">
            <Wordmark className="text-xl" />
          </Link>
          <span className="text-sm font-medium text-ink-600">Quizy</span>
        </div>
        <div className="bg-white rounded-card shadow-md border border-stone-100 p-6 sm:p-8 print:shadow-none print:border-0 print:p-0">
          {children}
        </div>
      </div>
    </div>
  );

  if (phase === "loading") {
    return shell(
      <p className="text-sm text-ink-600" role="status">Loading your quiz…</p>
    );
  }

  if (phase === "not_found") {
    return (
      <StatePage
        pose="lost"
        title="We could not find that quiz"
        description="Check the link your lecturer shared, then try again."
        action={<Link to="/"><Button variant="outline">Go home</Button></Link>}
      />
    );
  }

  if (phase === "error") {
    return (
      <StatePage
        pose="offline"
        title="Quizy could not load"
        description="Check your connection, then try again. Your attempt, if you started one, is kept."
        action={<Button onClick={() => window.location.reload()}>Try again</Button>}
      />
    );
  }

  if (phase === "already") {
    return (
      <StatePage
        pose="duplicate"
        title="Already started"
        description={`Registration number ${reg.trim().toUpperCase()} has already started this quiz. One attempt only — speak to your lecturer if this was not you.`}
        action={
          revisionOpen ? (
            <Button onClick={openRevision} disabled={busy}>Open revision sheet</Button>
          ) : (
            <Button variant="outline" onClick={() => setPhase("entry")}>Use a different reg number</Button>
          )
        }
      />
    );
  }

  if (phase === "revision" && revision) {
    return shell(
      <div>
        <p className="text-sm text-ink-600">
          {[revision.course_code, revision.course_title].filter(Boolean).join(" · ") || "Quizy"}
        </p>
        <h1 className="text-2xl font-display text-ink-900 mt-2">{revision.quiz_title}</h1>
        <p className="text-sm text-ink-600 mt-2">
          {revision.registration_number} · Score {revision.score} of {revision.total_marks}
        </p>
        <Button variant="outline" size="sm" className="print:hidden mt-5" onClick={() => window.print()}>
          <Printer size={16} /> Print revision sheet
        </Button>
        <div className="mt-6 divide-y divide-stone-100">
          {revision.questions.map((q, i) => (
            <section key={i} className="py-6">
              <h2 className="font-semibold text-ink-900">
                {i + 1}. {q.question}
              </h2>
              <ul className="mt-3 flex flex-col gap-1.5">
                {q.options.map((option, oi) => (
                  <li
                    key={oi}
                    className={`text-sm leading-relaxed ${
                      oi === q.correct_index
                        ? "text-ink-900 font-semibold"
                        : oi === q.selected_index
                          ? "text-ink-900"
                          : "text-ink-600"
                    }`}
                  >
                    {"ABCD"[oi]}. {option}
                    {oi === q.correct_index ? " — correct" : oi === q.selected_index ? " — your answer" : ""}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-ink-400 mt-3">
                {q.is_correct ? "You got this right." : q.selected_index === null ? "You left this blank." : "You got this wrong."}
                {q.source_ref ? ` Source: ${q.source_ref}.` : ""}
              </p>
              {q.explanation && <p className="text-sm text-ink-600 mt-2 leading-relaxed">{q.explanation}</p>}
            </section>
          ))}
        </div>
      </div>
    );
  }

  if (phase === "submitted" && score) {
    return (
      <StatePage
        pose="success"
        title={`You scored ${score.score} / ${score.total}`}
        description={
          revisionOpen
            ? "The quiz has closed. Open your revision sheet to read every question, answer and explanation, and print it for your notes."
            : "Your score is saved. Correct answers open after the quiz closes for everyone, so they cannot leak to classmates who have not started."
        }
        action={
          revisionOpen ? (
            <Button onClick={openRevision} disabled={busy}>
              <Printer size={16} /> Revision sheet
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={async () => {
                const quiz = await loadMeta();
                if (quiz?.revision_open) void openRevision();
              }}
            >
              Check if answers are open
            </Button>
          )
        }
        secondaryAction={
          entryError ? <p role="alert" className="text-sm text-ink-900">{entryError}</p> : undefined
        }
      />
    );
  }

  if (phase === "writing") {
    const q = questions[index];
    const answered = questions.filter((item) => answers[item.id] !== undefined && answers[item.id] !== null).length;
    if (!q) return shell(<p className="text-sm text-ink-600">Loading questions…</p>);
    const lowTime = remainingMs !== null && remainingMs < 60_000;
    return shell(
      <div className="relative">
        {/* Reg-number watermark: a leaked photo names its source. */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center overflow-hidden"
        >
          <span className="rotate-[-24deg] text-4xl font-medium text-ink-900/[0.04] whitespace-nowrap select-none">
            {reg.trim().toUpperCase()} · {reg.trim().toUpperCase()} · {reg.trim().toUpperCase()}
          </span>
        </div>

        <div className="flex items-end justify-between gap-4">
          <p className="text-sm text-ink-600 pb-1">
            Question {index + 1} of {questions.length}
          </p>
          <div className="text-right" role="timer" aria-label="Time left to answer">
            <p className="text-2xs text-ink-400 uppercase tracking-wide">Time left</p>
            <p className={`text-3xl font-medium font-display tabular-nums leading-none mt-1 ${lowTime ? "text-primary-700" : "text-ink-900"}`}>
              {remainingMs !== null ? formatClock(remainingMs) : "—"}
            </p>
          </div>
        </div>
        <div className="h-px bg-stone-100 mt-5 relative" aria-hidden="true">
          <div
            className="absolute inset-y-0 left-0 h-[2px] -top-px bg-primary-600 transition-all"
            style={{ width: `${((index + 1) / questions.length) * 100}%` }}
          />
        </div>

        <h1 className="text-2xl font-display text-ink-900 leading-snug mt-8">
          {q.question}
        </h1>

        <div className="mt-6 divide-y divide-stone-100 border-y border-stone-100" role="radiogroup" aria-label="Answer options">
          {q.options.map((option, oi) => {
            const selected = answers[q.id] === oi;
            return (
              <button
                key={oi}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => choose(q.id, oi)}
                className="w-full min-h-[56px] text-left py-3.5 flex items-center gap-4 transition-colors hover:bg-stone-50 focus-visible:outline-none focus-visible:shadow-focus-ring"
              >
                <span className={`text-sm font-medium w-5 shrink-0 ${selected ? "text-primary-700" : "text-ink-400"}`}>
                  {"ABCD"[oi]}
                </span>
                <span className={`flex-1 text-base leading-relaxed text-ink-900 ${selected ? "font-semibold" : ""}`}>{option}</span>
                {selected && <Check size={20} className="text-primary-700 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>

        <p className="text-xs text-ink-400 mt-4">
          {answered} of {questions.length} answered. Answers save as you tap.
          When time finishes, your answers submit automatically.
        </p>
        {entryError && (
          <p role="alert" className="text-sm font-medium text-ink-900 mt-4">
            {entryError}
          </p>
        )}

        {index < questions.length - 1 ? (
          <Button size="lg" className="w-full mt-7" onClick={() => setIndex(index + 1)}>
            Next question
          </Button>
        ) : (
          <Button size="lg" className="w-full mt-7" onClick={() => void submit()} disabled={busy}>
            {busy ? "Submitting…" : "Submit quiz"}
          </Button>
        )}
        {index > 0 && (
          <Button
            type="button"
            variant="ghost"
            className="w-full mt-2"
            onClick={() => setIndex(index - 1)}
          >
            <ChevronLeft size={16} /> Back
          </Button>
        )}
      </div>
    );
  }

  // Entry
  const state = meta?.window_state;
  return shell(
    <div>
      <p className="text-sm text-ink-600">
        {[meta?.course_code, meta?.course_title].filter(Boolean).join(" · ") || "Class quiz"}
      </p>
      <h1 className="text-2xl font-display text-ink-900 mt-2">
        {meta?.title ?? "Quiz"}
      </h1>

      {meta && (
        <div className="flex gap-2.5 mt-5">
          {[
            [meta.question_count, "Questions"],
            [meta.duration_minutes, "Minutes to answer"],
            [meta.start_window_minutes, "Minutes to start"],
          ].map(([val, label]) => (
            <div key={label as string} className="bg-stone-50 rounded-control px-3 py-2.5 text-center flex-1">
              <p className="text-lg font-medium tabular-nums text-ink-900">{val}</p>
              <p className="text-2xs text-ink-400 uppercase tracking-wide mt-0.5">{label}</p>
            </div>
          ))}
        </div>
      )}

      <p className="text-sm text-ink-600 leading-relaxed mt-5">
        Enter your registration number to start. You have one attempt only.
        Your timer starts when you tap Start. When time finishes, your
        answers submit automatically and your score shows. No work is lost.
      </p>

      {state === "not_open" && (
        <p role="status" className="text-sm font-medium text-ink-900 mt-5">
          This quiz has not opened yet. Wait for your lecturer, then refresh this page.
        </p>
      )}
      {(state === "start_window_closed" || state === "closed") && !revisionOpen && (
        <p role="status" className="text-sm font-medium text-ink-900 mt-5">
          Starting time has closed. Speak to your lecturer.
        </p>
      )}

      <div className="mt-7 flex flex-col gap-5">
        <TextField
          label="Registration number"
          value={reg}
          onChange={(e) => setReg(e.target.value)}
          placeholder="e.g. FUD/IT/2023/001"
          autoComplete="off"
        />
        {entryError && (
          <p role="alert" className="text-sm font-medium text-ink-900">
            {entryError}
          </p>
        )}
        {state === "open" && (
          <Button size="lg" className="w-full" onClick={() => void start()} disabled={busy}>
            {busy ? "Starting…" : "Start quiz"}
          </Button>
        )}
        {revisionOpen && (
          <Button size="lg" variant="outline" className="w-full" onClick={() => void openRevision()} disabled={busy || !reg.trim()}>
            <Printer size={16} /> Open revision sheet
          </Button>
        )}
      </div>
    </div>
  );
}
