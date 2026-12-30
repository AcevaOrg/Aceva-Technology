import type { PDFiumLibrary } from "@hyzyla/pdfium";
import sharp, { type Sharp } from "sharp";

/**
 * Turns one page of a stored file into a picture, on the server.
 *
 * A view-only document must be readable without its file ever leaving us: whatever PDF reaches a browser can be saved
 * from the browser's own viewer, whatever the headers say. So the public is sent these pictures instead. They carry no
 * text layer, no metadata and nothing of the original file.
 */

/** Longest side of a page picture, in pixels: an A4 page stays sharp on a high-density laptop screen. */
export const PAGE_IMAGE_MAX_EDGE = 2000;
export const PAGE_IMAGE_TYPE = "image/webp";

export interface PageImage {
  bytes: Buffer;
  pageCount: number;
}

let pdfium: Promise<PDFiumLibrary> | null = null;

function loadPdfium(): Promise<PDFiumLibrary> {
  pdfium ??= import("@hyzyla/pdfium")
    .then(({ PDFiumLibrary }) => PDFiumLibrary.init())
    .catch((error) => {
      // A failed start must not be remembered for the life of the process.
      pdfium = null;
      throw error;
    });
  return pdfium;
}

const encode = (image: Sharp) => image.webp({ quality: 84 }).toBuffer();

async function renderPdfPage(bytes: Uint8Array, page: number): Promise<PageImage | null> {
  const library = await loadPdfium();
  const document = await library.loadDocument(bytes);
  try {
    const pageCount = document.getPageCount();
    if (page > pageCount) return null;
    const pdfPage = document.getPage(page - 1);
    const { originalWidth, originalHeight } = pdfPage.getOriginalSize();
    const rendered = await pdfPage.render({
      scale: PAGE_IMAGE_MAX_EDGE / Math.max(originalWidth, originalHeight, 1),
      // Signatures and filled-in fields are drawn as form fields.
      renderFormFields: true,
      render: ({ data, width, height }) =>
        encode(sharp(data, { raw: { width, height, channels: 4 } }).flatten({ background: "#ffffff" })),
    });
    return { bytes: Buffer.from(rendered.data), pageCount };
  } finally {
    document.destroy();
  }
}

async function renderPicture(bytes: Uint8Array, page: number): Promise<PageImage | null> {
  if (page !== 1) return null;
  const picture = sharp(bytes)
    .rotate() // apply the camera's orientation before the metadata that records it is dropped
    .resize({ width: PAGE_IMAGE_MAX_EDGE, height: PAGE_IMAGE_MAX_EDGE, fit: "inside", withoutEnlargement: true });
  return { bytes: await encode(picture), pageCount: 1 };
}

/** The picture of a page (1-based), or null when the file has no such page. Throws when the file cannot be drawn. */
export async function renderPageImage(file: { bytes: Uint8Array; mimeType: string }, page: number): Promise<PageImage | null> {
  return file.mimeType === "application/pdf" ? renderPdfPage(file.bytes, page) : renderPicture(file.bytes, page);
}

/* ------------------------------------------------------------------ *
 * A small in-process cache                                             *
 * ------------------------------------------------------------------ */

const CACHE_LIMIT = 24;
const cache = new Map<string, PageImage>();

/**
 * Keyed by the file's content hash, so a replaced file can never be answered with the old picture. The caller decides
 * access first, on every request: a hit here is never a permission.
 */
export function cachedPageImage(sha256: string, page: number): PageImage | null {
  return cache.get(`${sha256}:${page}`) ?? null;
}

export function rememberPageImage(sha256: string, page: number, image: PageImage): void {
  cache.set(`${sha256}:${page}`, image);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
}
