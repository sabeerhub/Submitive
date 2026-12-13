import QRCode from "qrcode";

/**
 * Share flyer (Sabeer's idea): lecturer taps Share, link + flyer go
 * together. The flyer is generated client-side as a high-res PNG from the
 * form the lecturer already created — course code, course title, the
 * question, deadline, QR at the right. Red / Ink / White only.
 */

export interface FlyerFormInput {
  title: string;
  course_code?: string | null;
  course_title?: string | null;
  description?: string | null;
  instructions?: string | null;
  closes_at: string | null;
  timezone?: string | null;
  slug: string;
  /** "submission" (default, /s/:slug) or "quiz" (Quizy, /quiz/:slug). */
  kind?: "submission" | "quiz";
  /** Quizy detail line, e.g. "20 questions · 20 minutes · start within 10 minutes". */
  detail?: string;
}

export interface FlyerData {
  kind: "submission" | "quiz";
  courseCode: string;
  courseTitle: string;
  question: string;
  deadlineLabel: string;
  url: string;
  shortLink: string;
  shareText: string;
  fileName: string;
}

const QUESTION_MAX = 220;

export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1).trimEnd()}…`;
}

/** Deadline in the form's own timezone, e.g. "Friday 19 Dec · 11:59 PM". */
export function formatDeadline(closesAt: string, timezone?: string | null): string {
  const date = new Date(closesAt);
  const tz = timezone && timezone !== "UTC" ? timezone : undefined;
  try {
    const day = new Intl.DateTimeFormat("en-GB", {
      weekday: "long", day: "numeric", month: "short", timeZone: tz,
    }).format(date);
    const time = new Intl.DateTimeFormat("en-US", {
      hour: "numeric", minute: "2-digit", hour12: true, timeZone: tz,
    }).format(date);
    return `${day} · ${time}`;
  } catch {
    return date.toLocaleString();
  }
}

export function shapeFlyerData(form: FlyerFormInput, origin: string): FlyerData {
  const courseCode = (form.course_code ?? "").trim() || form.title;
  const courseTitle = (form.course_title ?? "").trim() || (form.course_code ? form.title : "Assignment submission");
  const kind = form.kind ?? "submission";
  const question = truncate(form.detail || form.instructions || form.description || form.title, QUESTION_MAX);
  const url = `${origin.replace(/\/$/, "")}/${kind === "quiz" ? "quiz" : "s"}/${form.slug}`;
  const shortLink = url.replace(/^https?:\/\//, "");
  const deadlineLabel = form.closes_at ? formatDeadline(form.closes_at, form.timezone) : "No deadline";
  const shareText =
    kind === "quiz"
      ? `${courseCode} — ${courseTitle}\nQuizy: ${form.title}\n${question}\nStart here (registration number only): ${url}`
      : `${courseCode} — ${courseTitle}\n${question}\nDeadline: ${deadlineLabel}\nSubmit here (no account needed): ${url}`;
  const fileName = `submitiv-${form.slug}-flyer.png`;
  return { kind, courseCode, courseTitle, question, deadlineLabel, url, shortLink, shareText, fileName };
}

export function whatsappShareUrl(data: FlyerData): string {
  return `https://wa.me/?text=${encodeURIComponent(data.shareText)}`;
}

export type ShareOutcome = "shared" | "downloaded" | "cancelled";

/** Pure decision: can this browser share files through the share sheet? */
export function canShareFlyerFile(
  nav: { share?: unknown; canShare?: (data: { files: File[] }) => boolean },
  file: File
): boolean {
  return typeof nav.share === "function" && typeof nav.canShare === "function" && nav.canShare({ files: [file] });
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const INK = "#1A0508";
const RED = "#DC2626";
const GREY = "#57534E";
const FONT = "Inter, ui-sans-serif, system-ui, sans-serif";

/** Render the flyer at 2x (3200x2262) so it stays sharp printed or projected. */
export async function renderFlyerPng(data: FlyerData): Promise<Blob> {
  const W = 1600;
  const H = 1131;
  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser.");
  ctx.scale(scale, scale);

  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = RED;
  ctx.fillRect(0, 0, W, 18);

  // Wordmark
  ctx.fillStyle = INK;
  ctx.font = `800 64px ${FONT}`;
  ctx.fillText("Submitiv", 80, 128);
  const wordWidth = ctx.measureText("Submitiv").width;
  ctx.fillStyle = RED;
  ctx.beginPath();
  ctx.arc(80 + wordWidth + 17, 121, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `700 30px ${FONT}`;
  ctx.fillText(data.kind === "quiz" ? "QUIZY — CLASS QUIZ" : "ASSIGNMENT SUBMISSION", 80, 180);

  // Course code + title (shrink long titles to fit the left column)
  ctx.fillStyle = INK;
  let codeSize = 110;
  ctx.font = `800 ${codeSize}px ${FONT}`;
  while (ctx.measureText(data.courseCode).width > 860 && codeSize > 44) {
    codeSize -= 6;
    ctx.font = `800 ${codeSize}px ${FONT}`;
  }
  ctx.fillText(data.courseCode, 80, 360);
  ctx.fillStyle = GREY;
  ctx.font = `400 52px ${FONT}`;
  ctx.fillText(truncate(data.courseTitle, 34), 80, 428);

  // The question
  ctx.fillStyle = RED;
  ctx.font = `700 34px ${FONT}`;
  ctx.fillText(data.kind === "quiz" ? "The quiz" : "The question", 80, 524);
  ctx.fillStyle = INK;
  ctx.font = `400 40px ${FONT}`;
  const lines = wrapText(ctx, data.question, 820).slice(0, 5);
  lines.forEach((line, i) => ctx.fillText(line, 80, 586 + i * 56));

  // Deadline ink box
  ctx.fillStyle = INK;
  ctx.beginPath();
  ctx.roundRect(80, 850, 800, 160, 24);
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `700 28px ${FONT}`;
  ctx.fillText(data.kind === "quiz" ? "START WINDOW OPENS" : "DEADLINE", 120, 908);
  ctx.font = `700 48px ${FONT}`;
  ctx.fillText(data.deadlineLabel, 120, 968);

  // QR card at the right
  ctx.strokeStyle = "#E7E5E4";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(1020, 220, 500, 660, 32);
  ctx.stroke();
  const qrDataUrl = await QRCode.toDataURL(data.url, {
    width: 920, margin: 1, color: { dark: INK, light: "#FFFFFF" },
  });
  const qrImg = new Image();
  await new Promise<void>((resolve, reject) => {
    qrImg.onload = () => resolve();
    qrImg.onerror = () => reject(new Error("Could not draw the QR code."));
    qrImg.src = qrDataUrl;
  });
  ctx.drawImage(qrImg, 1040, 250, 460, 460);
  ctx.fillStyle = INK;
  ctx.font = `700 44px ${FONT}`;
  ctx.fillText(data.kind === "quiz" ? "Scan to start" : "Scan to submit", 1040, 784);
  ctx.fillStyle = GREY;
  ctx.font = `400 34px ${FONT}`;
  ctx.fillText(data.kind === "quiz" ? "Registration number only" : "No account needed", 1040, 832);
  ctx.fillStyle = RED;
  ctx.font = `700 34px ${FONT}`;
  ctx.fillText(data.shortLink, 1020, 952);

  // Footer
  ctx.fillStyle = GREY;
  ctx.font = `400 28px ${FONT}`;
  ctx.fillText(
    data.kind === "quiz"
      ? "One attempt per registration number. Your score shows immediately after you submit."
      : "Keep your reference code after submitting. Track your mark and lecturer comments with it.",
    80, 1078
  );

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not create the flyer image."))), "image/png");
  });
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Share flyer + link together through the phone share sheet when the
 * browser supports file sharing; otherwise download the PNG (the caller
 * copies the link) so WhatsApp/notice-board sharing still works.
 */
export async function shareFlyer(data: FlyerData, blob: Blob): Promise<ShareOutcome> {
  const file = new File([blob], data.fileName, { type: "image/png" });
  if (canShareFlyerFile(navigator, file)) {
    try {
      await navigator.share({ files: [file], title: `${data.courseCode} submission`, text: data.shareText });
      return "shared";
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
      // fall through to download
    }
  }
  downloadBlob(blob, data.fileName);
  return "downloaded";
}
