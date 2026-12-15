import DOMPurify from "dompurify";

/**
 * Sanitizes submitter-supplied rich text before it is rendered as HTML
 * (Phase 3E-0 stored-XSS fix).
 *
 * Rich-text answers are authored by anonymous submitters, so the HTML is
 * fully untrusted: DOMPurify strips scripts, event-handler attributes,
 * `javascript:` URLs, and other active content while preserving ordinary
 * formatting (bold, lists, links with safe protocols, paragraphs) produced
 * by the rich-text editor. Every render of stored rich text MUST go through
 * this function — it is the single choke point for `dangerouslySetInnerHTML`
 * of user content in this codebase.
 */
export function sanitizeRichText(html: string): string {
  return DOMPurify.sanitize(html, {
    // Defence in depth on top of DOMPurify's defaults: no forms/inputs or
    // embedded style blocks in submission content, ever.
    ALLOWED_TAGS: ["p","br","strong","b","em","i","u","s","ul","ol","li","blockquote","code","pre","h1","h2","h3","h4","a"],
    ALLOWED_ATTR: ["href","title"],
    FORBID_TAGS: ["style", "form", "input", "button", "textarea", "select", "iframe", "object", "embed", "img"],
    FORBID_ATTR: ["style","class","id","target"],
  });
}
