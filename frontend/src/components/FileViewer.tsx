import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Minus, Plus, X } from "lucide-react";
import { api } from "../lib/api.js";
import { clampPage, clampZoom, fileKind, officeXmlToText, type FileKind } from "../lib/fileViewer.js";
import type { SubmissionFile } from "../types/domain.js";

interface Props {
  file: SubmissionFile;
  submissionId: string;
  /** Mobile bottom-sheet close. On desktop the viewer sits inline beside
   *  the review panel and the close button is hidden. */
  onClose: () => void;
}

const TEXT_PREVIEW_LIMIT = 200_000;

/** Inline preview so a reviewer can grade, comment or ask for correction
 *  without downloading first. Files stay private: every byte comes through
 *  the short-lived signed URL, refreshed once through the authenticated
 *  file-url endpoint if it expired while reviewing. */
export function FileViewer({ file, submissionId, onClose }: Props) {
  const kind = fileKind(file.mime_type, file.original_name);
  const [url, setUrl] = useState(file.download_url);
  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(kind !== "other");
  const refreshed = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfDoc = useRef<{ numPages: number; getPage: (n: number) => Promise<unknown> } | null>(null);

  useEffect(() => {
    setUrl(file.download_url);
    setZoom(1);
    setPage(1);
    setPageCount(0);
    setText(null);
    setError(null);
    setLoading(kind !== "other");
    refreshed.current = false;
    pdfDoc.current = null;
  }, [file.id, file.download_url, kind]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  /** Signed URLs live 300s. On the first failed fetch, mint a fresh one
   *  through the authenticated endpoint and retry once. */
  const refreshUrl = useCallback(async (): Promise<string | null> => {
    if (refreshed.current) return null;
    refreshed.current = true;
    try {
      const fresh = await api.get<{ download_url: string }>(
        `/submissions/manage/${submissionId}/files/${file.id}/url`
      );
      setUrl(fresh.download_url);
      return fresh.download_url;
    } catch {
      return null;
    }
  }, [file.id, submissionId]);

  const fetchBytes = useCallback(
    async (): Promise<ArrayBuffer> => {
      let res = await fetch(url);
      if (!res.ok) {
        const fresh = await refreshUrl();
        if (!fresh) throw new Error("expired");
        res = await fetch(fresh);
        if (!res.ok) throw new Error("expired");
      }
      return res.arrayBuffer();
    },
    [url, refreshUrl]
  );

  // PDF: load document once per file, render current page on page/zoom change.
  useEffect(() => {
    if (kind !== "pdf") return;
    let cancelled = false;
    (async () => {
      try {
        if (!pdfDoc.current) {
          const data = new Uint8Array(await fetchBytes());
          const pdfjs = await import("pdfjs-dist");
          const workerUrl = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
          pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
          pdfDoc.current = await pdfjs.getDocument({ data }).promise;
          if (cancelled) return;
          setPageCount(pdfDoc.current.numPages);
        }
        const doc = pdfDoc.current as {
          getPage: (n: number) => Promise<{
            getViewport: (o: { scale: number }) => { width: number; height: number };
            render: (o: unknown) => { promise: Promise<void> };
          }>;
        };
        const pdfPage = await doc.getPage(clampPage(page, pdfDoc.current.numPages));
        const base = pdfPage.getViewport({ scale: 1 });
        const containerWidth = canvasRef.current?.parentElement?.clientWidth ?? 640;
        const scale = (Math.min(containerWidth, 820) / base.width) * zoom;
        const viewport = pdfPage.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        await pdfPage.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        if (!cancelled) setLoading(false);
      } catch {
        if (!cancelled) {
          setLoading(false);
          setError("This PDF could not preview. Download it to read it.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, page, zoom, fetchBytes]);

  // Text and Office text previews.
  useEffect(() => {
    if (kind !== "text" && kind !== "docx" && kind !== "pptx") return;
    let cancelled = false;
    (async () => {
      try {
        const buffer = await fetchBytes();
        let extracted: string;
        if (kind === "text") {
          extracted = new TextDecoder().decode(buffer);
        } else {
          const JSZip = (await import("jszip")).default;
          const zip = await JSZip.loadAsync(buffer);
          if (kind === "docx") {
            const doc = zip.file("word/document.xml");
            if (!doc) throw new Error("no document.xml");
            extracted = officeXmlToText(await doc.async("string"));
          } else {
            const slides = Object.keys(zip.files)
              .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
              .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]));
            const parts: string[] = [];
            for (const [i, name] of slides.entries()) {
              const slideText = officeXmlToText(await zip.file(name)!.async("string"));
              if (slideText) parts.push(`Slide ${i + 1}\n${slideText}`);
            }
            extracted = parts.join("\n\n");
          }
        }
        if (cancelled) return;
        setText(
          extracted.length > TEXT_PREVIEW_LIMIT
            ? `${extracted.slice(0, TEXT_PREVIEW_LIMIT)}\n\nPreview shortened. Download the file to read the rest.`
            : extracted || "No readable text was found in this file."
        );
        setLoading(false);
      } catch {
        if (!cancelled) {
          setLoading(false);
          setError("This file could not preview. Download it to read it.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [kind, fetchBytes]);

  const zoomable = kind === "pdf" || kind === "image";

  return (
    <div
      role="dialog"
      aria-label={`Preview of ${file.original_name}`}
      className="fixed inset-x-0 bottom-0 top-16 z-40 flex flex-col bg-white rounded-t-panel shadow-lg lg:static lg:z-auto lg:rounded-card lg:border lg:border-stone-100 lg:shadow-none lg:max-h-[calc(100vh-8rem)]"
    >
      <div className="flex items-center gap-2 px-4 py-3 border-b border-stone-100">
        <FileText size={16} className="text-primary-600 shrink-0" />
        <p className="text-sm font-medium text-ink-900 truncate flex-1 min-w-0">{file.original_name}</p>
        {kind === "pdf" && pageCount > 0 && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              aria-label="Previous page"
              disabled={page <= 1}
              onClick={() => setPage((p) => clampPage(p - 1, pageCount))}
              className="min-w-[44px] min-h-[44px] grid place-items-center rounded-control text-ink-600 disabled:opacity-30"
            >
              <ChevronLeft size={18} />
            </button>
            <span className="text-xs text-ink-600 tabular-nums">
              {page} / {pageCount}
            </span>
            <button
              type="button"
              aria-label="Next page"
              disabled={page >= pageCount}
              onClick={() => setPage((p) => clampPage(p + 1, pageCount))}
              className="min-w-[44px] min-h-[44px] grid place-items-center rounded-control text-ink-600 disabled:opacity-30"
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}
        {zoomable && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => setZoom((z) => clampZoom(z - 0.25))}
              className="min-w-[44px] min-h-[44px] grid place-items-center rounded-control text-ink-600"
            >
              <Minus size={16} />
            </button>
            <span className="hidden sm:inline text-xs text-ink-600 tabular-nums w-10 text-center">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => setZoom((z) => clampZoom(z + 0.25))}
              className="min-w-[44px] min-h-[44px] grid place-items-center rounded-control text-ink-600"
            >
              <Plus size={16} />
            </button>
          </div>
        )}
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          aria-label={`Download ${file.original_name}`}
          className="min-w-[44px] min-h-[44px] grid place-items-center rounded-control text-ink-600 shrink-0"
        >
          <Download size={16} />
        </a>
        <button
          type="button"
          aria-label="Close preview"
          onClick={onClose}
          className="min-w-[44px] min-h-[44px] grid place-items-center rounded-control text-ink-600 shrink-0 lg:hidden"
        >
          <X size={18} />
        </button>
      </div>

      <p className="sm:hidden px-4 pb-2 text-sm font-medium text-ink-900 truncate border-b border-stone-100">
        {file.original_name}
      </p>

      <div className="flex-1 overflow-auto bg-stone-50 p-4">
        {loading && <p className="text-sm text-ink-600 text-center py-10">Loading preview…</p>}
        {error && (
          <div className="text-center py-10">
            <p className="text-sm text-ink-600">{error}</p>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 mt-4 px-4 min-h-[44px] rounded-control bg-primary-600 text-white text-sm font-medium"
            >
              <Download size={16} /> Download file
            </a>
          </div>
        )}
        {!error && kind === "pdf" && (
          <canvas ref={canvasRef} className="mx-auto bg-white shadow-sm max-w-none" aria-label="PDF page" />
        )}
        {!error && kind === "image" && (
          <img
            src={url}
            alt={file.original_name}
            style={{ width: `${zoom * 100}%` }}
            className="mx-auto max-w-none"
            onLoad={() => setLoading(false)}
            onError={async () => {
              const fresh = await refreshUrl();
              if (!fresh) {
                setLoading(false);
                setError("This image could not preview. Download it to view it.");
              }
            }}
          />
        )}
        {!error && text !== null && (
          <div className="bg-white rounded-card border border-stone-100 p-5 max-w-2xl mx-auto">
            {(kind === "docx" || kind === "pptx") && (
              <p className="text-xs text-ink-400 mb-4">
                Text preview only. Formatting and images are not shown. Download for the original.
              </p>
            )}
            <pre className="text-sm text-ink-900 whitespace-pre-wrap font-sans leading-relaxed">{text}</pre>
          </div>
        )}
        {!error && kind === "other" && (
          <div className="text-center py-10">
            <p className="text-sm text-ink-600">No preview for this file type.</p>
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 mt-4 px-4 min-h-[44px] rounded-control bg-primary-600 text-white text-sm font-medium"
            >
              <Download size={16} /> Download file
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

export type { FileKind };
