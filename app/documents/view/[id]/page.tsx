import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { isDatabaseConfigured } from "@/lib/db";
import { canAccessFile } from "@/lib/documents/access";
import { getDocument, isDocumentId } from "@/lib/documents/store";
import { ROUTES } from "@/lib/nav";
import { pageMetadata } from "@/lib/seo";
import DocumentViewer from "@/components/documents/DocumentViewer";

// Access is decided on every visit: never prerendered, never cached.
export const dynamic = "force-dynamic";

/** One title for every document, so a history entry or a shared link does not name a person. */
export const metadata: Metadata = {
  ...pageMetadata({
    title: "View Document",
    description: "A document from the ACEVA Technology registry, shown for viewing only.",
    path: ROUTES.documents,
    noIndex: true,
  }),
  // The `code` query value is a credential; it must not travel in a Referer header.
  referrer: "no-referrer",
};

interface ViewPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ code?: string | string[] }>;
}

/** Shows a view-only document page by page. The visitor's browser is sent pictures of the pages, never the file. */
export default async function ViewDocumentPage({ params, searchParams }: ViewPageProps) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const code = typeof query.code === "string" ? query.code : null;
  if (!isDocumentId(id) || !isDatabaseConfigured()) notFound();

  const record = await getDocument(id);
  if (!record || !canAccessFile({ record, role: "primary", code, asPages: true }).allowed) notFound();

  return <DocumentViewer id={id} title={record.title} code={code} />;
}
