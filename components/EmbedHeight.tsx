"use client";
import { useEffect } from "react";

/**
 * Tells the page that embeds this widget how tall it is, so /embed.js can size the
 * iframe without a scrollbar. Sends only a number; the loader checks the origin.
 */
export function EmbedHeight({ id }: { id: string | null }) {
  useEffect(() => {
    if (!id || window.parent === window) return;
    // Measure the widget itself: the document is never shorter than the frame, so it couldn't shrink.
    const el = document.querySelector<HTMLElement>(".embed-widget") ?? document.body;
    const send = () => window.parent.postMessage({ source: "neo-portal-widget", id, height: Math.ceil(el.getBoundingClientRect().bottom + window.scrollY) }, "*");
    send();
    const ro = new ResizeObserver(send);
    ro.observe(el);
    return () => ro.disconnect();
  }, [id]);
  return null;
}
