import { ApiError, methodNotAllowedHandler, optionsHandler, withRouteErrorHandling } from "@/lib/api/response";
import { isDatabaseConfigured } from "@/lib/db";
import { VIEWER_HEADER, canAccessFile, clientIpFromHeaders, fileSecurityHeaders, parsePageNumber } from "@/lib/documents/access";
import { PAGE_IMAGE_TYPE, cachedPageImage, rememberPageImage, renderPageImage, type PageImage } from "@/lib/documents/pageImage";
import { getDocument, getFile, isDocumentId } from "@/lib/documents/store";
import { checkRateLimit } from "@/lib/rateLimit";

/**
 * GET /api/documents/[id]/page?page=1&code=<optional>
 *
 * One page of a document as a picture, for the viewer at /documents/view/[id]. This is the only way a view-only
 * document reaches a visitor; the file itself is refused by the sibling /file route. The viewer names itself in a
 * request header, which an address typed or opened in a tab cannot do, so the picture has no page of its own to be
 * saved from. Every refusal is the same 404, as on /file.
 */
export const dynamic = "force-dynamic";

const NOT_FOUND = () => new ApiError("NOT_FOUND");

async function servePage(request: Request, requestId: string, params: Promise<{ id: string }>): Promise<Response> {
  const limit = checkRateLimit("documents-page", clientIpFromHeaders(request.headers));
  if (!limit.allowed) {
    throw new ApiError(
      "RATE_LIMITED",
      { retryAfter: limit.retryAfter, message: "Too many pages at once. Please wait a minute and try again." },
      { scope: "documents-page" },
    );
  }

  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const page = parsePageNumber(query.get("page"));
  if (!isDocumentId(id) || page === null || request.headers.get(VIEWER_HEADER) !== "1") throw NOT_FOUND();
  if (!isDatabaseConfigured()) throw NOT_FOUND();

  let image: PageImage | null = null;
  try {
    const record = await getDocument(id);
    if (!record) throw NOT_FOUND();
    if (!canAccessFile({ record, role: "primary", code: query.get("code"), asPages: true }).allowed) throw NOT_FOUND();

    const sha256 = record.files.find((file) => file.role === "primary")?.sha256 ?? "";
    image = cachedPageImage(sha256, page);
    if (!image) {
      const file = await getFile(id, "primary");
      if (!file) throw NOT_FOUND();
      image = await renderPageImage({ bytes: file.bytes, mimeType: file.meta.mimeType }, page);
      if (image) rememberPageImage(file.meta.sha256, page, image);
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // Only the class of failure is logged: a driver error message can carry connection detail.
    console.error(`[documents-page][${requestId}] page failure`, error instanceof Error ? error.name : typeof error);
    throw new ApiError("SERVICE_UNAVAILABLE", { message: "This document cannot be shown right now. Please try again shortly." });
  }
  if (!image) throw NOT_FOUND();

  return new Response(new Uint8Array(image.bytes), {
    status: 200,
    headers: {
      ...fileSecurityHeaders(),
      "Content-Type": PAGE_IMAGE_TYPE,
      "Content-Length": String(image.bytes.length),
      "X-Page-Count": String(image.pageCount),
      // Never kept by the browser or a CDN, so turning view off takes effect at once.
      "Cache-Control": "private, no-store",
    },
  });
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  return withRouteErrorHandling("documents-page", (req, requestId) => servePage(req, requestId, context.params))(request);
}

export const POST = methodNotAllowedHandler(["GET"]);
export const PUT = methodNotAllowedHandler(["GET"]);
export const PATCH = methodNotAllowedHandler(["GET"]);
export const DELETE = methodNotAllowedHandler(["GET"]);
export const OPTIONS = optionsHandler(["GET"]);
