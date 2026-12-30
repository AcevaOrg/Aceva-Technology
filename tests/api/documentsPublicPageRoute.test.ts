import { degrees, PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/documents/[id]/page/route";
import { setSqlClientForTests } from "@/lib/db";
import { inspectUpload } from "@/lib/documents/files";
import { PAGE_IMAGE_MAX_EDGE } from "@/lib/documents/pageImage";
import { ensureDocumentTables, resetDocumentTablesCache } from "@/lib/documents/schema";
import { createDocument, revokeDocument } from "@/lib/documents/store";
import { validateDocumentInput } from "@/lib/documents/validate";
import { resetRateLimitStore } from "@/lib/rateLimit";
import { createPgliteSql } from "../helpers/pgliteSql";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let pg: Awaited<ReturnType<typeof createPgliteSql>>;
let sequence = 0;

beforeAll(async () => {
  pg = await createPgliteSql();
  setSqlClientForTests(pg.sql);
  await ensureDocumentTables();
});

afterAll(async () => {
  setSqlClientForTests(null);
  resetDocumentTablesCache();
  await pg.close();
});

beforeEach(() => resetRateLimitStore());

async function pdfBytes(pages = 2): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  for (let n = 1; n <= pages; n += 1) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Certificate page ${n}`, { x: 60, y: 700, size: 40, font });
    if (n === 2) page.setRotation(degrees(90));
  }
  return Buffer.from(await doc.save());
}

function values(top: Record<string, unknown> = {}) {
  sequence += 1;
  const result = validateDocumentInput(
    {
      status: "published",
      visibility: "public",
      enableVerification: true,
      allowView: true,
      allowDownload: false,
      title: "ISO/IEC 27001:2022",
      holderName: "ACEVA Technology",
      referenceNo: `ACV/CERT/PAGE/${sequence}`,
      issuedOn: "2026-01-10",
      data: { direction: "held", issuing_body: "BSI" },
      ...top,
    },
    { category: "certification" },
  );
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.value;
}

async function seed(top: Record<string, unknown> = {}, name = "paper.pdf", bytes?: Buffer) {
  const upload = inspectUpload({ name, bytes: bytes ?? (await pdfBytes()) }, "primary");
  if (!upload.ok) throw new Error(upload.error);
  return createDocument(values(top), { primary: upload.file });
}

function ask(id: string, query = "", headers: Record<string, string> = { "x-document-viewer": "1" }): Promise<Response> {
  const request = new Request(`https://aceva.test/api/documents/${id}/page${query ? `?${query}` : ""}`, { headers });
  return GET(request, { params: Promise.resolve({ id }) });
}

describe("GET /api/documents/[id]/page", () => {
  it("draws each page of a view-only PDF as a picture that holds nothing of the file", async () => {
    const record = await seed();
    const first = await ask(record.id);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("image/webp");
    expect(first.headers.get("x-page-count")).toBe("2");
    expect(first.headers.get("cache-control")).toBe("private, no-store");
    expect(first.headers.get("content-disposition")).toBeNull();
    const picture = Buffer.from(await first.arrayBuffer());
    expect(picture.includes("%PDF")).toBe(false);
    const { width, height } = await sharp(picture).metadata();
    expect(Math.abs((height as number) - PAGE_IMAGE_MAX_EDGE)).toBeLessThanOrEqual(1);
    expect((width as number) < (height as number)).toBe(true);
    // The words were really drawn: a blank page has no dark pixels.
    expect((await sharp(picture).greyscale().stats()).channels[0].min).toBeLessThan(60);

    const second = await sharp(Buffer.from(await (await ask(record.id, "page=2")).arrayBuffer())).metadata();
    expect((second.width as number) > (second.height as number)).toBe(true);
    expect((await ask(record.id, "page=3")).status).toBe(404);
  });

  it("re-encodes an uploaded picture instead of sending the original", async () => {
    const original = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: "#336699" } }).png().toBuffer();
    const record = await seed({}, "scan.png", original);
    const response = await ask(record.id);
    expect(response.headers.get("x-page-count")).toBe("1");
    const sent = Buffer.from(await response.arrayBuffer());
    expect(sent.equals(original)).toBe(false);
    expect(await sharp(sent).metadata()).toMatchObject({ format: "webp", width: 2000, height: 1000 });
    expect((await ask(record.id, "page=2")).status).toBe(404);
  });

  it("answers only the viewer, so the address opened in a tab shows nothing", async () => {
    const record = await seed();
    expect((await ask(record.id, "", { accept: "text/html" })).status).toBe(404);
  });

  it("refuses bad pages and ids", async () => {
    const record = await seed();
    for (const page of ["0", "-1", "1.5", "abc", "99999", ""]) expect((await ask(record.id, `page=${page}`)).status, page).toBe(404);
    expect((await ask("not-a-uuid")).status).toBe(404);
  });

  it("refuses hidden records, and opens an unlisted one only with its code", async () => {
    const draft = await seed({ status: "draft" });
    const hidden = await seed({ visibility: "private" });
    const closed = await seed({ allowView: false });
    for (const record of [draft, hidden, closed]) {
      expect((await ask(record.id, `code=${record.verificationCode}`)).status).toBe(404);
    }
    const unlisted = await seed({ visibility: "unlisted" });
    expect((await ask(unlisted.id)).status).toBe(404);
    expect((await ask(unlisted.id, `code=${unlisted.verificationCode}`)).status).toBe(200);
  });

  it("checks access on every request, even for a page it has already drawn", async () => {
    const record = await seed();
    expect((await ask(record.id)).status).toBe(200);
    await revokeDocument(record.id, "issued in error");
    expect((await ask(record.id)).status).toBe(404);
  });

  it("answers 503, and keeps working, when a file cannot be drawn", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = await seed({}, "broken.pdf", Buffer.from("%PDF-1.7\nnot really a document\n%%EOF\n"));
    expect((await ask(broken.id)).status).toBe(503);
    expect((await ask((await seed()).id)).status).toBe(200);
  });

  it("answers other methods with 405", async () => {
    expect((await POST(new Request("https://aceva.test/x", { method: "POST" }))).status).toBe(405);
  });
});
