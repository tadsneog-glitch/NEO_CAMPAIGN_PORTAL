import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { AttachmentError, checkAttachment, safeFileName, zipEntryNames } from "@/lib/messages/files";
import { makeZip } from "./support/zip";

const enc = (s: string) => new TextEncoder().encode(s);

describe("message attachment checks (by contents, not name)", () => {
  it("accepts PDF, Word, Excel, text and CSV", async () => {
    expect((await checkAttachment(enc("%PDF-1.7\n%…"))).mime).toBe("application/pdf");
    const docx = makeZip({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<w/>" });
    expect(zipEntryNames(docx)).toEqual(["[Content_Types].xml", "word/document.xml"]);
    expect((await checkAttachment(docx)).ext).toBe("docx");
    expect((await checkAttachment(makeZip({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<x/>" }))).ext).toBe("xlsx");
    expect((await checkAttachment(enc("Case,Union,Employees\n00-RC-1,Demo,25\n"))).mime).toBe("text/csv");
    expect((await checkAttachment(enc("Meeting notes for Tuesday.\nBring the petition."))).mime).toBe("text/plain");
  });

  it("re-encodes images to WebP and drops location data", async () => {
    const jpeg = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#134074" } })
      .withMetadata({ exif: { IFD0: { Copyright: "secret" } } }).jpeg().toBuffer();
    const out = await checkAttachment(new Uint8Array(jpeg));
    expect(out.mime).toBe("image/webp");
    const meta = await sharp(out.data).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.exif).toBeUndefined();
  });

  it("refuses programs, web pages, SVG, archives, macro files and disguised files", async () => {
    const refuse = async (b: Uint8Array) => expect(checkAttachment(b)).rejects.toBeInstanceOf(AttachmentError);
    await refuse(new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04])); // Windows .exe ("invoice.pdf" renamed)
    await refuse(new Uint8Array([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01])); // Linux executable
    await refuse(enc("<!DOCTYPE html><script>alert(1)</script>"));
    await refuse(enc('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>'));
    await refuse(makeZip({ "payload.exe": "MZ" })); // plain zip archive
    await refuse(makeZip({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<w/>", "word/vbaProject.bin": "macro" }));
    await refuse(enc("\u0000\u0001binary"));
    await refuse(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])); // truncated "JPEG"
    await refuse(new Uint8Array(0));
    await refuse(new Uint8Array(10 * 1024 * 1024 + 1));
  });

  it("makes safe file names", () => {
    expect(safeFileName("../../etc/passwd", "txt")).toBe("passwd.txt");
    expect(safeFileName("C:\\Users\\me\\report.final.docx", "docx")).toBe("report.final.docx");
    expect(safeFileName(".hidden", "txt")).toBe("hidden.txt");
    expect(safeFileName("Q3 report <final>.exe", "pdf")).toBe("Q3 report _final_.pdf");
    expect(safeFileName("", "pdf")).toBe("file.pdf");
  });
});
