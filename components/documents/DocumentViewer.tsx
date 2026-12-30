"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { pageImageHref } from "./format";
import styles from "./viewer.module.css";

interface PageProps {
  id: string;
  title: string;
  code: string | null;
  page: number;
  onCount: (count: number) => void;
}

/** One page, fetched when it is about to scroll into view and drawn on a canvas, so there is no image or file link on the page. */
function ViewerPage({ id, title, code, page, onCount }: PageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const abort = new AbortController();

    const load = async () => {
      try {
        const response = await fetch(pageImageHref(id, page, code), {
          headers: { "X-Document-Viewer": "1" },
          cache: "no-store",
          signal: abort.signal,
        });
        if (!response.ok) throw new Error(String(response.status));
        const bitmap = await createImageBitmap(await response.blob());
        if (abort.signal.aborted) return;
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        bitmap.close();
        setState("ready");
        onCount(Number(response.headers.get("x-page-count")) || 1);
      } catch {
        if (!abort.signal.aborted) setState("failed");
      }
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void load();
      },
      { rootMargin: "800px 0px" },
    );
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      abort.abort();
    };
  }, [id, code, page, onCount, attempt]);

  return (
    <div className={styles.sheet} data-state={state}>
      <canvas ref={canvasRef} className={styles.canvas} role="img" aria-label={`${title}, page ${page}`} />
      {state === "loading" ? (
        <p className={styles.status} role="status">
          Loading page {page}…
        </p>
      ) : null}
      {state === "failed" ? (
        <div className={styles.status} role="alert">
          <p>This page could not be loaded.</p>
          <button
            type="button"
            className={styles.retry}
            onClick={() => {
              setState("loading");
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The view-only reader. The server never sends the file here, only pictures of its pages. Blocking the context menu and
 * printing are courtesies on top of that: they remove the easy ways to keep a picture, not a determined visitor's.
 */
export default function DocumentViewer({ id, title, code }: { id: string; title: string; code: string | null }) {
  const [count, setCount] = useState(1);
  const onCount = useCallback((next: number) => setCount(next), []);

  return (
    <section className={styles.viewer} aria-labelledby="viewer-title">
      <header className={styles.head}>
        <h1 id="viewer-title" className={styles.title}>
          {title}
        </h1>
        <p className={styles.note}>View only{count > 1 ? ` · ${count} pages` : ""}</p>
      </header>
      <div className={styles.pages} onContextMenu={(event) => event.preventDefault()} onDragStart={(event) => event.preventDefault()}>
        {Array.from({ length: count }, (_, index) => (
          <ViewerPage key={index} id={id} title={title} code={code} page={index + 1} onCount={onCount} />
        ))}
      </div>
      <p className={styles.printNote}>This document is available for viewing online only.</p>
    </section>
  );
}
