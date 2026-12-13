/**
 * Slide text extraction for Quizy, fully client-side: the lecturer's file
 * never uploads anywhere; only the extracted text is sent for AI drafting.
 * PDF via pdf.js, PPTX via JSZip (slides are XML). Old binary .ppt cannot
 * be read in a browser honestly, so it gets a plain message, not fake text.
 */

export interface ExtractedSlides {
  text: string;
  /** e.g. "24 pages" / "18 slides" */
  unitLabel: string;
  /** True when so little text came out that AI questions would be poor. */
  littleText: boolean;
}

const LITTLE_TEXT_CHARS = 600;

/** Sabeer, 2026-12-13: a quiz can come from 3–4 lectures, max 5 files. */
export const MAX_QUIZ_FILES = 5;
/** Matches the backend lecture_text limit for AI generation. */
export const MAX_LECTURE_TEXT_CHARS = 60_000;

export interface UploadedMaterial {
  id: string;
  name: string;
  unitLabel: string;
  text: string;
  littleText: boolean;
}

/**
 * How many of `incomingCount` new files fit beside `existingCount`.
 * Returns the plain-words error when some do not fit, else null.
 */
export function checkFileCount(
  existingCount: number,
  incomingCount: number
): { accepted: number; error: string | null } {
  const room = Math.max(0, MAX_QUIZ_FILES - existingCount);
  const accepted = Math.min(room, incomingCount);
  if (accepted === incomingCount) return { accepted, error: null };
  const leftOut = incomingCount - accepted;
  return {
    accepted,
    error:
      accepted === 0
        ? `You can upload up to ${MAX_QUIZ_FILES} slide files. Remove one first, then add another.`
        : `You can upload up to ${MAX_QUIZ_FILES} slide files, so ${leftOut} file${leftOut === 1 ? " was" : "s were"} not added.`,
  };
}

/**
 * Join extracted files into one lecture text for the AI. Each file keeps
 * its name header and its [Page n]/[Slide n] markers, so source_ref can
 * cite e.g. "Lecture 2.pdf, Slide 4" honestly.
 */
export function combineUploadedMaterials(files: UploadedMaterial[]): {
  text: string;
  tooLarge: boolean;
} {
  const joined = files
    .map((f) => `=== File: ${f.name} ===\n${f.text.trim()}`)
    .join("\n\n");
  return {
    text: joined.slice(0, MAX_LECTURE_TEXT_CHARS),
    tooLarge: joined.length > MAX_LECTURE_TEXT_CHARS,
  };
}

export async function extractSlidesText(file: File): Promise<ExtractedSlides> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".pdf")) return extractPdf(file);
  if (name.endsWith(".pptx")) return extractPptx(file);
  if (name.endsWith(".ppt")) {
    throw new Error(
      "Old .ppt files cannot be read here. Save the slides as .pptx or PDF, or paste the text instead."
    );
  }
  if (name.endsWith(".txt") || name.endsWith(".md")) {
    const text = await file.text();
    return { text, unitLabel: "text file", littleText: text.trim().length < LITTLE_TEXT_CHARS };
  }
  throw new Error("Upload a PDF or PPTX of your slides, or paste the lecture text instead.");
}

async function extractPdf(file: File): Promise<ExtractedSlides> {
  const pdfjs = await import("pdfjs-dist");
  const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const line = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    // Page markers let AI cite source_ref like "page 4" honestly.
    if (line) pages.push(`[Page ${i}] ${line}`);
  }
  const text = pages.join("\n\n");
  return {
    text,
    unitLabel: `${doc.numPages} page${doc.numPages === 1 ? "" : "s"}`,
    littleText: text.trim().length < LITTLE_TEXT_CHARS,
  };
}

async function extractPptx(file: File): Promise<ExtractedSlides> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const slideNames = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0]));
  if (slideNames.length === 0) {
    throw new Error("No slides were found in that file. Try a PDF export, or paste the text instead.");
  }
  const slides: string[] = [];
  for (let i = 0; i < slideNames.length; i++) {
    const xml = await zip.files[slideNames[i]].async("string");
    const texts = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map((m) => decodeXml(m[1]));
    const line = texts.join(" ").replace(/\s+/g, " ").trim();
    if (line) slides.push(`[Slide ${i + 1}] ${line}`);
  }
  const text = slides.join("\n\n");
  return {
    text,
    unitLabel: `${slideNames.length} slide${slideNames.length === 1 ? "" : "s"}`,
    littleText: text.trim().length < LITTLE_TEXT_CHARS,
  };
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
