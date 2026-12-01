"use client";
/**
 * Live updates: listens for new messages the signed-in user is allowed to read
 * (Supabase Realtime applies the same database read rules) and refreshes the page.
 */
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/browser";

export function LiveUpdates({ conversationId }: { conversationId?: string }) {
  const router = useRouter();
  useEffect(() => {
    const sb = supabaseBrowser();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => router.refresh(), 300); };
    const channel = sb.channel(`messages-${conversationId ?? "inbox"}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "messages", ...(conversationId ? { filter: `conversation_id=eq.${conversationId}` } : {}) }, refresh)
      .subscribe();
    return () => { if (timer) clearTimeout(timer); void sb.removeChannel(channel); };
  }, [conversationId, router]);
  return null;
}
