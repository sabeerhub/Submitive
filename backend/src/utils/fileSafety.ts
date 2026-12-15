export function safeOriginalName(name: string, ext: string): string {
  const base = name.split(/[\\/]/).pop()?.replace(/[\u0000-\u001f\u007f%]/g, "").trim() || "file";
  const stem = base.replace(/\.[^.]*$/, "").replace(/^\.+/, "").slice(0, 120) || "file";
  return `${stem}.${ext.toLowerCase()}`;
}
