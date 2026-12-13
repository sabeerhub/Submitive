/** Pure helpers for the submission file viewer: what can preview inline,
 *  and the zoom/page maths. Kept separate from the component so the rules
 *  are unit-tested without rendering. */

export type FileKind = "pdf" | "image" | "text" | "docx" | "pptx" | "other";

const EXT_KIND: Record<string, FileKind> = {
  pdf: "pdf",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  bmp: "image",
  txt: "text",
  md: "text",
  csv: "text",
  log: "text",
  docx: "docx",
  pptx: "pptx",
};

/** Classify by MIME first (server-derived from storage), extension as the
 *  fallback for generic octet-stream uploads. Legacy .doc/.ppt are "other":
 *  no honest inline preview exists for them, download only. */
export function fileKind(mimeType: string, originalName: string): FileKind {
  const mime = (mimeType || "").toLowerCase();
  if (mime === "application/pdf") return "pdf";
  if (mime.startsWith("image/")) return "image";
  if (mime.startsWith("text/")) return "text";
  if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation") return "pptx";
  const ext = originalName.split(".").pop()?.toLowerCase() ?? "";
  return EXT_KIND[ext] ?? "other";
}

export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 3;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(zoom * 100) / 100));
}

export function clampPage(page: number, pageCount: number): number {
  if (pageCount < 1) return 1;
  return Math.min(pageCount, Math.max(1, Math.floor(page) || 1));
}

/** Human label for what the viewer will do, shown on the file row. */
export function previewLabel(kind: FileKind): string {
  switch (kind) {
    case "pdf":
      return "Preview";
    case "image":
      return "Preview";
    case "text":
      return "Preview";
    case "docx":
    case "pptx":
      return "Text preview";
    default:
      return "Download";
  }
}

/** Extract readable text from Office XML (docx document.xml / pptx slide
 *  XML). Paragraphs become lines; everything else is stripped. This is an
 *  honest text preview — formatting, images and layout are not shown. */
export function officeXmlToText(xml: string): string {
  return xml
    .replace(/<a:p[ >][\s\S]*?<\/a:p>|<w:p[ >][\s\S]*?<\/w:p>/g, (para) => {
      const runs = [...para.matchAll(/<a:t[^>]*>([^<]*)<\/a:t>|<w:t[^>]*>([^<]*)<\/w:t>/g)]
        .map((m) => m[1] ?? m[2] ?? "")
        .join("");
      return `${runs}\n`;
    })
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
