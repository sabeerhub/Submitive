/**
 * Paste-to-questions parser — the honest no-AI path. A lecturer pastes
 * questions they already have (from slides, Word, WhatsApp) in a simple
 * numbered format and gets editable draft questions. Nothing is invented:
 * a question without a marked answer is reported, never guessed.
 *
 * Format:
 *   1. What does CPU stand for?
 *   A. Central Processing Unit
 *   B. Computer Personal Unit
 *   C. Central Program Utility
 *   D. Core Processing Utility
 *   Answer: A
 */

export interface DraftQuestion {
  question: string;
  question_type: "mcq" | "true_false";
  options: string[];
  correct_index: number;
  difficulty: "easy" | "medium" | "hard";
  marks: 1;
  explanation?: string | null;
  source_ref?: string | null;
  source: "manual" | "ai" | "pasted";
}

export interface ParseResult {
  questions: DraftQuestion[];
  problems: string[];
}

const QUESTION_RE = /^\s*(?:Q\s*)?(\d+)\s*[.):\-]\s*(.+)$/i;
const OPTION_RE = /^\s*([A-Da-d])\s*[.):\-]\s*(.+)$/;
const ANSWER_RE = /^\s*(?:answer|correct(?:\s+answer)?)\s*[:\-]?\s*([A-Da-d])\b/i;
const TF_ANSWER_RE = /^\s*(?:answer|correct(?:\s+answer)?)\s*[:\-]?\s*(true|false)\b/i;

export function parsePastedQuestions(text: string): ParseResult {
  const questions: DraftQuestion[] = [];
  const problems: string[] = [];
  let current: { question: string; options: string[]; answer: number | null; number: string } | null = null;
  // True/False: "Answer: True" with no A-D options.

  const finish = () => {
    if (!current) return;
    if (current.options.length === 0 && current.answer !== null && current.answer <= 1) {
      questions.push({
        question: current.question,
        question_type: "true_false",
        options: ["True", "False"],
        correct_index: current.answer,
        difficulty: "medium",
        marks: 1,
        source: "pasted",
      });
    } else if (current.options.length !== 4) {
      problems.push(`Question ${current.number} has ${current.options.length} options — it needs exactly 4 (A–D), or Answer: True/False, so it was skipped.`);
    } else if (current.answer === null) {
      problems.push(`Question ${current.number} has no "Answer: X" line, so it was skipped — the correct answer is never guessed.`);
    } else {
      questions.push({
        question: current.question,
        question_type: "mcq",
        options: current.options,
        correct_index: current.answer,
        difficulty: "medium",
        marks: 1,
        source: "pasted",
      });
    }
    current = null;
  };

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const tfAnswer = line.match(TF_ANSWER_RE);
    if (tfAnswer && current && current.options.length === 0) {
      current.answer = tfAnswer[1].toLowerCase() === "true" ? 0 : 1;
      continue;
    }
    const answer = line.match(ANSWER_RE);
    if (answer && current) {
      current.answer = answer[1].toUpperCase().charCodeAt(0) - 65;
      continue;
    }
    const option = line.match(OPTION_RE);
    // An option line only counts while collecting options for a question;
    // a lone "A. ..." before any question is treated as question text below.
    if (option && current && current.options.length < 4 && option[1].toUpperCase().charCodeAt(0) - 65 === current.options.length) {
      current.options.push(option[2].trim());
      continue;
    }
    const question = line.match(QUESTION_RE);
    if (question) {
      finish();
      current = { question: question[2].trim(), options: [], answer: null, number: question[1] };
      continue;
    }
    // Continuation line: append to the question while no options yet.
    if (current && current.options.length === 0) {
      current.question = `${current.question} ${line}`.trim();
    }
  }
  finish();
  return { questions, problems };
}
