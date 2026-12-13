import { useEffect, useMemo, useState } from "react";
import { Copy, Download, MessageCircle, Share2 } from "lucide-react";
import { Modal } from "./ui/Modal.js";
import { Button } from "./ui/Button.js";
import { useToast } from "../contexts/ToastContext.js";
import {
  downloadBlob,
  renderFlyerPng,
  shapeFlyerData,
  shareFlyer,
  whatsappShareUrl,
  type FlyerFormInput,
} from "../lib/flyer.js";

/**
 * Lecturer taps Share: the flyer and the link go together. Preview first,
 * then share sheet (flyer image + text), WhatsApp text, download PNG for
 * the notice board, or copy the link.
 */
export function ShareFlyerDialog({
  form,
  open,
  onClose,
}: {
  form: FlyerFormInput | null;
  open: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);

  const data = useMemo(
    () => (form ? shapeFlyerData(form, location.origin) : null),
    [form]
  );

  useEffect(() => {
    if (!open || !data) return;
    let cancelled = false;
    setBlob(null);
    setError(null);
    renderFlyerPng(data)
      .then((png) => {
        if (cancelled) return;
        setBlob(png);
        setPreviewUrl(URL.createObjectURL(png));
      })
      .catch(() => {
        if (!cancelled) setError("Couldn't generate the flyer on this device. You can still copy the link.");
      });
    return () => {
      cancelled = true;
    };
  }, [open, data]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!form || !data) return null;

  const onShare = async () => {
    if (!blob) return;
    setSharing(true);
    try {
      const outcome = await shareFlyer(data, blob);
      if (outcome === "shared") toast.show("Flyer and link shared");
      if (outcome === "downloaded") {
        await navigator.clipboard.writeText(data.shareText).catch(() => undefined);
        toast.show("Flyer downloaded and share text copied — paste it with the flyer");
      }
    } finally {
      setSharing(false);
    }
  };

  const onCopy = async () => {
    await navigator.clipboard.writeText(data.url);
    toast.show("Link copied to clipboard");
  };

  return (
    <Modal open={open} onClose={onClose} title="Share submission" width="max-w-2xl">
      <div className="flex flex-col gap-4">
        <div className="rounded-card border border-stone-100 overflow-hidden bg-white">
          {previewUrl ? (
            <img src={previewUrl} alt={`Share flyer for ${data.courseCode}`} className="w-full h-auto" />
          ) : (
            <div className="aspect-[1600/1131] flex items-center justify-center text-sm text-ink-400">
              {error ?? "Generating flyer…"}
            </div>
          )}
        </div>
        <p className="font-mono text-sm text-primary-700 break-all">{data.url}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <Button onClick={onShare} disabled={!blob || sharing} className="min-h-[44px]">
            <Share2 size={16} /> {sharing ? "Sharing…" : "Share flyer + link"}
          </Button>
          <a
            href={whatsappShareUrl(data)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-control border border-stone-200 text-sm font-medium text-ink-900 hover:border-stone-300 transition-colors"
          >
            <MessageCircle size={16} /> WhatsApp
          </a>
          <Button
            variant="outline"
            disabled={!blob}
            className="min-h-[44px]"
            onClick={() => blob && downloadBlob(blob, data.fileName)}
          >
            <Download size={16} /> Download flyer PNG
          </Button>
          <Button variant="outline" className="min-h-[44px]" onClick={onCopy}>
            <Copy size={16} /> Copy link
          </Button>
        </div>
        <p className="text-xs text-ink-400">
          Students scan the QR or open the link. No account needed. The flyer is generated from this
          submission's course, question and deadline.
        </p>
      </div>
    </Modal>
  );
}
