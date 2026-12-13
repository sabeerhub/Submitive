import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, Trash2, Check, ArrowLeft, X, Copy, Share2, UploadCloud, ListChecks } from "lucide-react";
import { DashboardLayout } from "../../components/DashboardLayout.js";
import { Card } from "../../components/ui/Card.js";
import { Button } from "../../components/ui/Button.js";
import { TextField } from "../../components/ui/TextField.js";
import { StatusBadge } from "../../components/ui/Badge.js";
import { Tooltip } from "../../components/ui/Tooltip.js";
import { EmptyState } from "../../components/EmptyState.js";
import { SkeletonRows } from "../../components/ui/Skeleton.js";
import { ErrorState } from "../../components/ui/ErrorState.js";
import { useAuth } from "../../contexts/AuthContext.js";
import { useToast } from "../../contexts/ToastContext.js";
import { api } from "../../lib/api.js";
import { parsePastedQuestions, type DraftQuestion } from "../../lib/quizParse.js";
import {
  MAX_QUIZ_FILES,
  checkFileCount,
  combineUploadedMaterials,
  extractSlidesText,
  type UploadedMaterial,
} from "../../lib/extractSlides.js";
import { ShareFlyerDialog } from "../../components/ShareFlyerDialog.js";

/**
 * Quizy — the quiz generator, replacing Templates (Sabeer, 2026-12-13).
 * Lecturer builds questions three honest ways: type them, paste them in
 * numbered format, or AI-draft from lecture text when the server has a key
 * (honest error when it does not — never fake AI). Every question is
 * reviewed/edited here; Publish is the explicit approval. Students get one
 * link, one attempt per reg number, server timer, server grading.
 */

interface QuizSummary {
  id: string;
  title: string;
  course_code: string | null;
  course_title: string | null;
  slug: string | null;
  status: "draft" | "published" | "closed";
  opens_at: string | null;
  start_window_minutes: number;
  duration_minutes: number;
  question_count: number;
  attempt_count: number;
  started_count?: number;
  writing_count?: number;
  revision_open?: boolean;
}

interface ResultRow {
  id: string;
  registration_number: string;
  score: number | null;
  total_marks: number | null;
  tab_switches: number;
  started_at: string;
  submitted_at: string | null;
}

const blankQuestion = (type: "mcq" | "true_false" = "mcq"): DraftQuestion => ({
  question: "",
  question_type: type,
  options: type === "mcq" ? ["", "", "", ""] : ["True", "False"],
  correct_index: 0,
  difficulty: "medium",
  marks: 1,
  explanation: "",
  source_ref: "",
  source: "manual",
});

// System field styles, same as FormBuilder textarea/select.
const textareaClass =
  "w-full rounded-control border border-stone-200 px-3.5 py-2.5 text-sm text-ink-900 placeholder:text-ink-400 bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500";

const selectClass =
  "rounded-control border border-stone-200 px-3.5 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500";

const statusLabel = (status: QuizSummary["status"]) =>
  status === "published" ? "Live" : status === "closed" ? "Closed" : "Draft";


export default function Quiz() {
  const { activeWorkspace } = useAuth();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const [quizzes, setQuizzes] = useState<QuizSummary[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [view, setView] = useState<"list" | "builder" | "results">("list");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [resultsFor, setResultsFor] = useState<QuizSummary | null>(null);
  const [results, setResults] = useState<ResultRow[] | null>(null);
  const [monitor, setMonitor] = useState<{ started: number; writing: number; submitted: number } | null>(null);
  const [shareQuiz, setShareQuiz] = useState<QuizSummary | null>(null);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedMaterial[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Builder state
  const [title, setTitle] = useState("");
  const [courseCode, setCourseCode] = useState("");
  const [courseTitle, setCourseTitle] = useState("");
  const [startWindow, setStartWindow] = useState(10);
  const [duration, setDuration] = useState(20);
  const [questions, setQuestions] = useState<DraftQuestion[]>([blankQuestion()]);
  const [lectureText, setLectureText] = useState("");
  const [aiCount, setAiCount] = useState(10);
  const [pasteText, setPasteText] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [materialMode, setMaterialMode] = useState<"upload" | "paste">("upload");
  const [showPasteQuestions, setShowPasteQuestions] = useState(false);

  const load = () => {
    if (!activeWorkspace) return;
    setLoadError(false);
    api
      .get<{ quizzes: QuizSummary[] }>(`/quiz?workspace_id=${activeWorkspace.id}`)
      .then((res) => setQuizzes(res.quizzes))
      .catch(() => setLoadError(true));
  };
  useEffect(load, [activeWorkspace]);

  const openBuilder = async (quiz?: QuizSummary) => {
    setBuilderError(null);
    setUploadedFiles([]);
    setUploadNote(null);
    setUploadError(null);
    setLectureText("");
    if (!quiz) {
      setEditingId(null);
      setTitle("");
      setCourseCode("");
      setCourseTitle("");
      setStartWindow(10);
      setDuration(20);
      setQuestions([blankQuestion()]);
      setView("builder");
      return;
    }
    try {
      const res = await api.get<{ quiz: QuizSummary; questions: DraftQuestion[] }>(`/quiz/${quiz.id}`);
      setEditingId(quiz.id);
      setTitle(res.quiz.title);
      setCourseCode(res.quiz.course_code ?? "");
      setCourseTitle(res.quiz.course_title ?? "");
      setStartWindow(res.quiz.start_window_minutes);
      setDuration(res.quiz.duration_minutes);
      setQuestions(res.questions.length ? res.questions : [blankQuestion()]);
      setView("builder");
    } catch (err) {
      toast.show(err instanceof Error ? err.message : "Could not open that quiz.", "error");
    }
  };

  // Dashboard quick action: /dashboard/quiz?new=1 opens the builder.
  const openedFromLink = useRef(false);
  useEffect(() => {
    if (searchParams.get("new") === "1" && !openedFromLink.current) {
      openedFromLink.current = true;
      void openBuilder();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const validQuestions = questions.filter(
    (q) => q.question.trim() && q.options.every((o) => o.trim())
  );

  const saveDraft = async (): Promise<string | null> => {
    if (!activeWorkspace) return null;
    if (!title.trim()) {
      setBuilderError("Give the quiz a title first.");
      return null;
    }
    const payload = {
      title: title.trim(),
      course_code: courseCode.trim() || null,
      course_title: courseTitle.trim() || null,
      start_window_minutes: startWindow,
      duration_minutes: duration,
      questions: validQuestions,
    };
    if (editingId) {
      await api.put(`/quiz/${editingId}`, payload);
      return editingId;
    }
    const res = await api.post<{ quiz: QuizSummary }>("/quiz", {
      workspace_id: activeWorkspace.id,
      ...payload,
    });
    setEditingId(res.quiz.id);
    return res.quiz.id;
  };

  const handleSave = async () => {
    setBusy("save");
    setBuilderError(null);
    try {
      if (await saveDraft()) {
        toast.show("Draft saved");
        load();
      }
    } catch (err) {
      setBuilderError(err instanceof Error ? err.message : "Could not save the draft.");
    } finally {
      setBusy(null);
    }
  };

  const handlePublish = async () => {
    if (validQuestions.length === 0) {
      setBuilderError("Add at least one complete question, review it, then publish.");
      return;
    }
    setBusy("publish");
    setBuilderError(null);
    try {
      const id = await saveDraft();
      if (!id) return;
      const res = await api.post<{ quiz: QuizSummary }>(`/quiz/${id}/publish`, {});
      toast.show("Quiz published — share the link with your class");
      setView("list");
      load();
      if (res.quiz.slug) {
        await navigator.clipboard?.writeText(`${window.location.origin}/quiz/${res.quiz.slug}`).catch(() => {});
      }
    } catch (err) {
      setBuilderError(err instanceof Error ? err.message : "Could not publish the quiz.");
    } finally {
      setBusy(null);
    }
  };

  const handleGenerate = async () => {
    if (!activeWorkspace) return;
    setBusy("ai");
    setBuilderError(null);
    try {
      const res = await api.post<{ questions: DraftQuestion[] }>("/quiz/generate", {
        workspace_id: activeWorkspace.id,
        lecture_text: lectureText,
        count: aiCount,
      });
      setQuestions((prev) => [...prev.filter((q) => q.question.trim()), ...res.questions]);
      toast.show(`${res.questions.length} draft questions added — review every answer before publishing`);
    } catch (err) {
      setBuilderError(err instanceof Error ? err.message : "AI generation failed.");
    } finally {
      setBusy(null);
    }
  };

  const applyUploadedFiles = (files: UploadedMaterial[]) => {
    setUploadedFiles(files);
    const combined = combineUploadedMaterials(files);
    setLectureText(combined.text);
    const little = files.filter((f) => f.littleText).map((f) => f.name);
    const notes: string[] = [];
    if (files.length > 0) {
      notes.push(
        `Text read from ${files.length} file${files.length === 1 ? "" : "s"}. Check it below, then generate.`
      );
    }
    if (little.length > 0) {
      notes.push(
        `Only a little text was found in ${little.join(", ")}. Scanned slides make poor questions — paste the text for better questions.`
      );
    }
    if (combined.tooLarge) {
      notes.push(
        "Together these files have more text than Quizy can send at once, so only the first part is used. Remove a file, or trim the text below."
      );
    }
    setUploadNote(notes.length ? notes.join(" ") : null);
  };

  const handleUpload = async (chosen: FileList | null) => {
    const incoming = chosen ? Array.from(chosen) : [];
    if (incoming.length === 0) return;
    setUploadError(null);
    const { accepted, error } = checkFileCount(uploadedFiles.length, incoming.length);
    if (error) setUploadError(error);
    if (accepted === 0) return;
    setBusy("upload");
    const added: UploadedMaterial[] = [];
    const problems: string[] = [];
    for (const file of incoming.slice(0, accepted)) {
      try {
        const extracted = await extractSlidesText(file);
        added.push({
          id: `${file.name}-${file.size}-${file.lastModified}`,
          name: file.name,
          unitLabel: extracted.unitLabel,
          text: extracted.text,
          littleText: extracted.littleText,
        });
      } catch (err) {
        problems.push(err instanceof Error ? err.message : `Could not read ${file.name}.`);
      }
    }
    if (added.length > 0) applyUploadedFiles([...uploadedFiles, ...added]);
    if (problems.length > 0) {
      setUploadError((prev) => [prev, ...problems].filter(Boolean).join(" "));
    }
    setBusy(null);
  };

  const removeUploadedFile = (id: string) => {
    applyUploadedFiles(uploadedFiles.filter((f) => f.id !== id));
  };

  const handlePaste = () => {
    const { questions: parsed, problems } = parsePastedQuestions(pasteText);
    if (parsed.length) {
      setQuestions((prev) => [...prev.filter((q) => q.question.trim()), ...parsed]);
      setPasteText("");
      toast.show(`${parsed.length} questions added — review every answer before publishing`);
    }
    setBuilderError(problems.length ? problems.join(" ") : null);
  };

  const openResults = async (quiz: QuizSummary) => {
    setResultsFor(quiz);
    setResults(null);
    setMonitor(null);
    setView("results");
    try {
      const res = await api.get<{ results: ResultRow[]; monitor: typeof monitor }>(`/quiz/${quiz.id}/results`);
      setResults(res.results);
      setMonitor(res.monitor);
    } catch (err) {
      toast.show(err instanceof Error ? err.message : "Could not load results.", "error");
      setResults([]);
    }
  };

  // Live monitor: refresh counts while the results page is open.
  useEffect(() => {
    if (view !== "results" || !resultsFor || resultsFor.status !== "published") return;
    const timer = setInterval(() => {
      api
        .get<{ results: ResultRow[]; monitor: typeof monitor }>(`/quiz/${resultsFor.id}/results`)
        .then((res) => {
          setResults(res.results);
          setMonitor(res.monitor);
        })
        .catch(() => {});
    }, 10_000);
    return () => clearInterval(timer);
  }, [view, resultsFor]);

  const shareLink = (quiz: QuizSummary) =>
    quiz.slug ? `${window.location.origin}/quiz/${quiz.slug}` : null;

  const backLink = (
    <button
      onClick={() => setView("list")}
      className="inline-flex items-center gap-1 text-sm font-medium text-primary-700 min-h-[44px]"
    >
      <ArrowLeft size={16} /> Quizy
    </button>
  );

  if (view === "results" && resultsFor) {
    return (
      <DashboardLayout title="Quizy results" action={<span />}>
        {backLink}
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-semibold text-ink-900">{resultsFor.title}</h2>
              <p className="text-xs text-ink-400 mt-1">
                {[resultsFor.course_code, resultsFor.course_title].filter(Boolean).join(" · ") || "Class list"}
              </p>
              {monitor && (
                <p className="text-sm text-ink-600 mt-3" role="status">
                  {monitor.started} started · {monitor.writing} writing · {monitor.submitted} submitted
                </p>
              )}
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                api.download(`/quiz/${resultsFor.id}/results.csv`, `quiz-results-${resultsFor.slug ?? resultsFor.id}.csv`)
              }
            >
              Download class list (CSV)
            </Button>
          </div>

          {results === null ? (
            <div className="mt-6"><SkeletonRows /></div>
          ) : results.length === 0 ? (
            <p className="text-sm text-ink-600 mt-6">No student has started yet. Share the quiz link with your class.</p>
          ) : (
            <div className="mt-4 divide-y divide-stone-100">
              {results.map((r) => (
                <div key={r.id} className="flex items-center justify-between py-4">
                  <div className="min-w-0">
                    <p className="font-medium text-ink-900 truncate">{r.registration_number}</p>
                    <p className="text-xs text-ink-400 mt-1">
                      {r.submitted_at
                        ? `Submitted ${new Date(r.submitted_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
                        : "Still writing"}
                      {r.tab_switches > 0 ? ` · left tab ${r.tab_switches}×` : ""}
                    </p>
                  </div>
                  <p className="font-semibold text-ink-900 shrink-0">
                    {r.submitted_at ? `${r.score} / ${r.total_marks}` : "—"}
                  </p>
                </div>
              ))}
            </div>
          )}
          <p className="text-xs text-ink-400 mt-4">
            Leaving the tab is logged. A high count is a reason to ask questions, not proof on its own.
          </p>
        </Card>
      </DashboardLayout>
    );
  }

  if (view === "builder") {
    return (
      <DashboardLayout title={editingId ? "Edit Quizy" : "New Quizy"} action={<span />}>
        {backLink}
        <div className="flex flex-col gap-6">
          {/* Step 1 — Material */}
          <Card>
            <h2 className="font-semibold text-ink-900 mb-4">1. Lecture material</h2>
            <p className="text-sm text-ink-600">
              Upload your slides or paste the lecture text. Quizy drafts questions for your review.
              Nothing is published until you approve it.
            </p>

            <div className="mt-5 flex gap-3" role="tablist" aria-label="Lecture material source">
              {(["upload", "paste"] as const).map((mode) => (
                <Button
                  key={mode}
                  type="button"
                  size="sm"
                  variant={materialMode === mode ? "primary" : "outline"}
                  role="tab"
                  aria-selected={materialMode === mode}
                  onClick={() => setMaterialMode(mode)}
                >
                  {mode === "upload" ? "Upload slides" : "Paste text"}
                </Button>
              ))}
            </div>

            {materialMode === "upload" ? (
              <div className="mt-5">
                <label
                  className={`block rounded-control border-2 border-dashed px-4 py-6 text-center transition-colors duration-fast ${
                    uploadedFiles.length >= MAX_QUIZ_FILES
                      ? "border-stone-200 opacity-50"
                      : "border-stone-200 hover:border-stone-300 cursor-pointer"
                  }`}
                >
                  <UploadCloud size={20} className="mx-auto text-ink-400 mb-2" aria-hidden="true" />
                  <span className="block text-sm text-ink-600">
                    {busy === "upload" ? (
                      "Reading slides…"
                    ) : uploadedFiles.length >= MAX_QUIZ_FILES ? (
                      `${MAX_QUIZ_FILES} files added`
                    ) : (
                      <>
                        Upload up to 5 slide files, or <span className="text-primary-700 font-medium">browse</span>
                      </>
                    )}
                  </span>
                  <span className="block text-xs text-ink-400 mt-1">
                    PDF or PPTX, for example 3 or 4 lectures. Read on this device. Only the text is sent.
                  </span>
                  <input
                    type="file"
                    multiple
                    accept=".pdf,.pptx,.ppt,.txt,.md"
                    className="sr-only"
                    aria-label="Upload up to 5 slide files, PDF or PPTX"
                    disabled={uploadedFiles.length >= MAX_QUIZ_FILES || busy === "upload"}
                    onChange={(e) => {
                      void handleUpload(e.target.files);
                      e.target.value = "";
                    }}
                  />
                </label>

                {uploadedFiles.length > 0 && (
                  <div className="mt-4">
                    <p className="text-xs text-ink-400" role="status">
                      {uploadedFiles.length} of {MAX_QUIZ_FILES} files
                    </p>
                    <div className="divide-y divide-stone-100">
                      {uploadedFiles.map((f) => (
                        <div key={f.id} className="flex items-center justify-between py-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-ink-900 truncate">{f.name}</p>
                            <p className="text-xs text-ink-400 mt-0.5">
                              {f.unitLabel}
                              {f.littleText ? " · little text found" : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            aria-label={`Remove ${f.name}`}
                            onClick={() => removeUploadedFile(f.id)}
                            className="text-ink-400 hover:text-ink-900 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
                          >
                            <X size={16} />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {uploadError && (
                  <p role="alert" className="text-sm font-medium text-ink-900 mt-4">{uploadError}</p>
                )}
                {uploadNote && (
                  <p role="status" className="text-sm text-ink-600 mt-4">{uploadNote}</p>
                )}
                {lectureText && (
                  <div className="mt-4 flex flex-col gap-1.5">
                    <label className="text-sm font-medium text-ink-900">Text read from slides</label>
                    <textarea
                      className={`${textareaClass} min-h-[120px]`}
                      value={lectureText}
                      onChange={(e) => setLectureText(e.target.value)}
                      aria-label="Text read from slides"
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-5 flex flex-col gap-1.5">
                <label className="text-sm font-medium text-ink-900">Lecture text</label>
                <textarea
                  className={`${textareaClass} min-h-[160px]`}
                  value={lectureText}
                  onChange={(e) => setLectureText(e.target.value)}
                  placeholder="Paste lecture text here"
                  aria-label="Lecture text"
                />
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-end gap-4">
              <div className="w-32">
                <TextField label="Questions" type="number" min={1} max={50} value={aiCount}
                  onChange={(e) => setAiCount(Number(e.target.value) || 10)} />
              </div>
              <Button variant="outline" onClick={handleGenerate} disabled={busy === "ai" || lectureText.trim().length < 200}>
                {busy === "ai" ? "Generating…" : "Generate questions"}
              </Button>
            </div>

            <button
              type="button"
              onClick={() => setShowPasteQuestions((v) => !v)}
              aria-expanded={showPasteQuestions}
              className="mt-2 inline-flex items-center min-h-[44px] text-sm font-medium text-primary-700"
            >
              Already have questions? Paste them instead
            </button>
            {showPasteQuestions && (
              <div>
                <p className="text-xs text-ink-400">
                  Numbered format: 1. Question? then options A–D, then Answer: B.
                  A question with no marked answer is skipped, never guessed.
                </p>
                <textarea
                  className={`${textareaClass} mt-3 min-h-[120px]`}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder={"1. What does CPU stand for?\nA. Central Processing Unit\nB. …\nC. …\nD. …\nAnswer: A"}
                  aria-label="Pasted questions"
                />
                <Button variant="outline" size="sm" className="mt-3" onClick={handlePaste} disabled={!pasteText.trim()}>
                  Add questions
                </Button>
              </div>
            )}
          </Card>

          {/* Step 2 — Questions */}
          <Card>
            <h2 className="font-semibold text-ink-900 mb-4">2. Questions</h2>
            <p className="text-sm text-ink-600">
              {validQuestions.length} ready. Check each question and tap the correct answer.
              Every question is 1 mark.
            </p>

            <div className="mt-2 divide-y divide-stone-100">
              {questions.map((q, qi) => (
                <article key={qi} className="py-6">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs text-ink-400">
                      Question {qi + 1}
                      {q.source === "ai" ? " · AI draft, check it" : q.source === "pasted" ? " · Pasted" : ""}
                    </p>
                    <button
                      aria-label={`Remove question ${qi + 1}`}
                      className="text-ink-400 hover:text-ink-900 transition-colors min-h-[44px] min-w-[44px] -mr-3 flex items-center justify-center"
                      onClick={() => setQuestions((prev) => prev.filter((_, i) => i !== qi))}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <textarea
                    className={`${textareaClass} font-medium`}
                    rows={2}
                    value={q.question}
                    placeholder="Type the question"
                    aria-label={`Question ${qi + 1} text`}
                    onChange={(e) =>
                      setQuestions((prev) => prev.map((p, i) => (i === qi ? { ...p, question: e.target.value } : p)))
                    }
                  />
                  <div className="mt-3 flex flex-col gap-2">
                    {q.options.map((option, oi) => (
                      <div key={oi} className="flex items-center gap-2">
                        <button
                          type="button"
                          aria-label={`Mark option ${"ABCD"[oi]} as correct for question ${qi + 1}`}
                          aria-pressed={q.correct_index === oi}
                          onClick={() =>
                            setQuestions((prev) => prev.map((p, i) => (i === qi ? { ...p, correct_index: oi } : p)))
                          }
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center shrink-0"
                        >
                          {q.correct_index === oi ? (
                            <span className="h-7 w-7 rounded-full bg-primary-600 text-white flex items-center justify-center">
                              <Check size={16} />
                            </span>
                          ) : (
                            <span className="text-sm font-medium text-ink-400">{"ABCD"[oi]}</span>
                          )}
                        </button>
                        <input
                          className={`flex-1 min-w-0 rounded-control border border-stone-200 px-3.5 min-h-[48px] text-base text-ink-900 placeholder:text-ink-400 bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500 ${
                            q.correct_index === oi ? "font-semibold" : ""
                          }`}
                          value={option}
                          placeholder={`Option ${"ABCD"[oi]}`}
                          aria-label={`Question ${qi + 1} option ${"ABCD"[oi]}`}
                          onChange={(e) =>
                            setQuestions((prev) =>
                              prev.map((p, i) =>
                                i === qi
                                  ? { ...p, options: p.options.map((o, j) => (j === oi ? e.target.value : o)) }
                                  : p
                              )
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4">
                    <div className="flex flex-col gap-1.5">
                      <label className="text-sm font-medium text-ink-900">Type</label>
                      <select
                        className={selectClass}
                        value={q.question_type}
                        aria-label={`Question ${qi + 1} type`}
                        onChange={(e) => {
                          const type = e.target.value as "mcq" | "true_false";
                          setQuestions((prev) =>
                            prev.map((p, i) =>
                              i === qi
                                ? {
                                    ...p,
                                    question_type: type,
                                    options: type === "mcq" ? [p.options[0] ?? "", p.options[1] ?? "", "", ""] : ["True", "False"],
                                    correct_index: Math.min(p.correct_index, type === "mcq" ? 3 : 1),
                                  }
                                : p
                            )
                          );
                        }}
                      >
                        <option value="mcq">Multiple choice</option>
                        <option value="true_false">True / False</option>
                      </select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="text-sm font-medium text-ink-900">Difficulty</label>
                      <select
                        className={selectClass}
                        value={q.difficulty}
                        aria-label={`Question ${qi + 1} difficulty`}
                        onChange={(e) =>
                          setQuestions((prev) =>
                            prev.map((p, i) => (i === qi ? { ...p, difficulty: e.target.value as DraftQuestion["difficulty"] } : p))
                          )
                        }
                      >
                        <option value="easy">Easy</option>
                        <option value="medium">Medium</option>
                        <option value="hard">Hard</option>
                      </select>
                    </div>
                    <TextField
                      label="Source (slide/page)"
                      value={q.source_ref ?? ""}
                      placeholder="Slide 4"
                      onChange={(e) =>
                        setQuestions((prev) => prev.map((p, i) => (i === qi ? { ...p, source_ref: e.target.value } : p)))
                      }
                    />
                  </div>
                  <div className="mt-4 flex flex-col gap-1.5">
                    <label className="text-sm font-medium text-ink-900">Explanation for the revision sheet (optional)</label>
                    <textarea
                      className={textareaClass}
                      rows={2}
                      value={q.explanation ?? ""}
                      placeholder="Why the correct answer is correct"
                      aria-label={`Question ${qi + 1} explanation`}
                      onChange={(e) =>
                        setQuestions((prev) => prev.map((p, i) => (i === qi ? { ...p, explanation: e.target.value } : p)))
                      }
                    />
                  </div>
                </article>
              ))}
            </div>
            <div className="flex flex-wrap gap-3">
              <Button type="button" variant="outline" size="sm" onClick={() => setQuestions((prev) => [...prev, blankQuestion("mcq")])}>
                <Plus size={16} /> Multiple choice
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setQuestions((prev) => [...prev, blankQuestion("true_false")])}>
                <Plus size={16} /> True / False
              </Button>
            </div>
          </Card>

          {/* Step 3 — Settings */}
          <Card>
            <h2 className="font-semibold text-ink-900 mb-4">3. Settings</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <TextField label="Quiz title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Week 5 test — Processes" />
              </div>
              <TextField label="Course code (optional)" value={courseCode} onChange={(e) => setCourseCode(e.target.value)} placeholder="CSC 308" />
              <TextField label="Course title (optional)" value={courseTitle} onChange={(e) => setCourseTitle(e.target.value)} placeholder="Operating Systems" />
              <TextField
                label="Students can start within (minutes)"
                type="number" min={1} max={10080} value={startWindow}
                onChange={(e) => setStartWindow(Number(e.target.value) || 10)}
              />
              <TextField
                label="Time to answer (minutes)"
                type="number" min={1} max={600} value={duration}
                onChange={(e) => setDuration(Number(e.target.value) || 20)}
              />
            </div>
            <p className="text-xs text-ink-400 mt-4">
              After you publish, students have {startWindow} minutes to start.
              Each student then has {duration} minutes to answer. The server
              keeps the time, so changing a phone clock does not help.
            </p>
          </Card>

          {builderError && (
            <p role="alert" className="text-sm font-medium text-ink-900">{builderError}</p>
          )}
          <div className="flex justify-end gap-3 pb-8">
            <Button type="button" variant="outline" onClick={handleSave} disabled={busy !== null}>
              {busy === "save" ? "Saving…" : "Save draft"}
            </Button>
            <Button type="button" onClick={handlePublish} disabled={busy !== null}>
              {busy === "publish" ? "Publishing…" : "Publish quiz"}
            </Button>
          </div>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout
      title="Quizy"
      action={
        <Button size="md" onClick={() => openBuilder()}>
          <Plus size={16} /> <span className="hidden sm:inline">New Quizy</span>
        </Button>
      }
    >
      <Card>
        {loadError ? (
          <ErrorState
            title="Quizzes could not load"
            description="This does not mean they are gone. Check your connection, then try again."
            action={<Button onClick={load}>Try again</Button>}
          />
        ) : quizzes === null ? (
          <SkeletonRows count={4} height="h-16" />
        ) : quizzes.length === 0 ? (
          <EmptyState
            icon={<ListChecks size={20} />}
            title="No quizzes yet"
            description="Create a quiz from your slides or lecture text. Students answer from one link, no account needed."
            action={
              <Button onClick={() => openBuilder()}>
                <Plus size={16} /> Create a quiz
              </Button>
            }
          />
        ) : (
          <div className="divide-y divide-stone-100">
            {quizzes.map((quiz) => {
              const link = shareLink(quiz);
              const primaryAction =
                quiz.status === "draft"
                  ? () => openBuilder(quiz)
                  : () => openResults(quiz);
              return (
                <div
                  key={quiz.id}
                  className="flex flex-col gap-1 py-4 hover:bg-stone-50 -mx-6 px-6 transition-colors duration-fast sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <button
                    type="button"
                    onClick={primaryAction}
                    className="flex-1 min-w-0 text-left min-h-[44px]"
                    aria-label={`${quiz.title}, ${statusLabel(quiz.status)}`}
                  >
                    <span className="block font-medium text-ink-900 truncate">{quiz.title}</span>
                    <span className="block text-xs text-ink-400 mt-1 truncate">
                      {quiz.course_code ? `${quiz.course_code} · ` : ""}
                      {quiz.status !== "draft" ? `${quiz.attempt_count} submitted` : `${quiz.question_count} questions`}
                      {` · ${quiz.duration_minutes} minutes to answer`}
                    </span>
                  </button>
                  <div className="flex items-center justify-end gap-1 sm:gap-4 shrink-0 -mr-3 sm:mr-0">
                    {quiz.status === "published" && link && (
                      <Tooltip label="Copy link">
                        <button
                          type="button"
                          aria-label={`Copy quiz link for ${quiz.title}`}
                          className="text-ink-400 hover:text-ink-900 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center"
                          onClick={async () => {
                            await navigator.clipboard?.writeText(link).catch(() => {});
                            toast.show("Quiz link copied");
                          }}
                        >
                          <Copy size={16} />
                        </button>
                      </Tooltip>
                    )}
                    {quiz.status === "published" && quiz.slug && (
                      <Tooltip label="Share flyer + link">
                        <button
                          type="button"
                          aria-label={`Share flyer and link for ${quiz.title}`}
                          className="text-ink-400 hover:text-ink-900 transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center"
                          onClick={() => setShareQuiz(quiz)}
                        >
                          <Share2 size={16} />
                        </button>
                      </Tooltip>
                    )}
                    {quiz.status === "published" && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={async () => {
                          await api.post(`/quiz/${quiz.id}/close`, {});
                          toast.show("Quiz closed");
                          load();
                        }}
                      >
                        Close
                      </Button>
                    )}
                    <StatusBadge status={quiz.status === "published" ? "live" : quiz.status} />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      <ShareFlyerDialog
        open={shareQuiz !== null}
        onClose={() => setShareQuiz(null)}
        form={
          shareQuiz?.slug
            ? {
                kind: "quiz",
                title: shareQuiz.title,
                course_code: shareQuiz.course_code,
                course_title: shareQuiz.course_title,
                detail: `${shareQuiz.question_count} questions · ${shareQuiz.duration_minutes} minutes to answer`,
                closes_at: shareQuiz.opens_at ?? new Date().toISOString(),
                slug: shareQuiz.slug,
              }
            : null
        }
      />
    </DashboardLayout>
  );
}
