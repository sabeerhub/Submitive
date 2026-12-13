import { describe, expect, it } from "vitest";
import { clampPage, clampZoom, fileKind, officeXmlToText, previewLabel } from "./fileViewer.js";

describe("fileKind", () => {
  it("classifies by MIME type first", () => {
    expect(fileKind("application/pdf", "x.bin")).toBe("pdf");
    expect(fileKind("image/png", "x")).toBe("image");
    expect(fileKind("text/plain", "x")).toBe("text");
    expect(
      fileKind("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "x")
    ).toBe("docx");
    expect(
      fileKind("application/vnd.openxmlformats-officedocument.presentationml.presentation", "x")
    ).toBe("pptx");
  });

  it("falls back to extension for generic uploads", () => {
    expect(fileKind("application/octet-stream", "Assignment.PDF")).toBe("pdf");
    expect(fileKind("", "photo.jpeg")).toBe("image");
    expect(fileKind("", "notes.md")).toBe("text");
    expect(fileKind("", "slides.pptx")).toBe("pptx");
  });

  it("legacy office and unknown types are download-only", () => {
    expect(fileKind("application/msword", "old.doc")).toBe("other");
    expect(fileKind("application/zip", "bundle.zip")).toBe("other");
    expect(fileKind("", "no-extension")).toBe("other");
  });
});

describe("zoom and page clamps", () => {
  it("clamps zoom to 50%–300%", () => {
    expect(clampZoom(0.1)).toBe(0.5);
    expect(clampZoom(9)).toBe(3);
    expect(clampZoom(1.25)).toBe(1.25);
  });

  it("clamps page into range", () => {
    expect(clampPage(0, 10)).toBe(1);
    expect(clampPage(99, 10)).toBe(10);
    expect(clampPage(3, 0)).toBe(1);
  });
});

describe("previewLabel", () => {
  it("is honest about office files", () => {
    expect(previewLabel("pdf")).toBe("Preview");
    expect(previewLabel("docx")).toBe("Text preview");
    expect(previewLabel("other")).toBe("Download");
  });
});

describe("officeXmlToText", () => {
  it("extracts docx paragraphs as lines", () => {
    const xml = `<w:document><w:body><w:p><w:r><w:t>Hello </w:t></w:r><w:r><w:t>world</w:t></w:r></w:p><w:p><w:r><w:t>Second &amp; last</w:t></w:r></w:p></w:body></w:document>`;
    expect(officeXmlToText(xml)).toBe("Hello world\nSecond & last");
  });

  it("extracts pptx slide text", () => {
    const xml = `<p:sld><a:p><a:r><a:t>Title</a:t></a:r></a:p><a:p><a:r><a:t>Point one</a:t></a:r></a:p></p:sld>`;
    expect(officeXmlToText(xml)).toBe("Title\nPoint one");
  });
});
