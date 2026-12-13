import { describe, expect, it } from "vitest";
import { parsePastedQuestions } from "./quizParse.js";

describe("parsePastedQuestions", () => {
  it("parses the numbered A–D format with answers", () => {
    const { questions, problems } = parsePastedQuestions(
      [
        "1. What does CPU stand for?",
        "A. Central Processing Unit",
        "B. Computer Personal Unit",
        "C. Central Program Utility",
        "D. Core Processing Utility",
        "Answer: A",
        "",
        "2) Which is an input device?",
        "a) Monitor",
        "b) Keyboard",
        "c) Printer",
        "d) Speaker",
        "Correct answer: B",
      ].join("\n")
    );
    expect(problems).toEqual([]);
    expect(questions).toHaveLength(2);
    expect(questions[0].correct_index).toBe(0);
    expect(questions[1].options[1]).toBe("Keyboard");
    expect(questions[1].source).toBe("pasted");
  });

  it("never guesses a missing answer — reports and skips", () => {
    const { questions, problems } = parsePastedQuestions(
      ["1. No answer marked?", "A. x", "B. y", "C. z", "D. w"].join("\n")
    );
    expect(questions).toHaveLength(0);
    expect(problems[0]).toContain("never guessed");
  });

  it("parses True/False with Answer: True", () => {
    const { questions, problems } = parsePastedQuestions(
      ["1. Round Robin uses a time quantum.", "Answer: True"].join("\n")
    );
    expect(problems).toEqual([]);
    expect(questions[0].question_type).toBe("true_false");
    expect(questions[0].options).toEqual(["True", "False"]);
    expect(questions[0].correct_index).toBe(0);
  });

  it("skips questions without exactly 4 options", () => {
    const { questions, problems } = parsePastedQuestions(
      ["1. Short?", "A. x", "B. y", "Answer: A"].join("\n")
    );
    expect(questions).toHaveLength(0);
    expect(problems[0]).toContain("exactly 4");
  });
});
