"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ImagePlus, Send } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getMessageImageUrl, sendMessage } from "@/lib/messaging/actions";
import type { Database } from "@/lib/types/database.types";

type Message = Database["public"]["Tables"]["messages"]["Row"];

/**
 * FR-COM-01/02/03/04, FR-MSG-03/04. Loads history, then subscribes to
 * Supabase Realtime for new messages (FR-COM-03) — no polling. The
 * sender's own message is appended from the server action's response, so
 * it shows up immediately even if their Realtime connection is down; if
 * the connection drops and recovers, anything missed in between is
 * re-fetched. Image attachments
 * (FR-COM-04) upload directly to the message-attachments Storage bucket
 * from the browser (storage RLS enforces can_access_conversation(), same
 * as the messages table itself), then sendMessage() just records the
 * resulting path.
 */
export function MessageThread({
  conversationId,
  organizationId,
  currentProfileId,
  canPost,
  initialMessages,
  senderNames,
}: {
  conversationId: string;
  organizationId: string;
  currentProfileId: string;
  canPost: boolean;
  initialMessages: Message[];
  senderNames: Record<string, string>;
}) {
  const [messages, setMessages] = useState<Message[]>(initialMessages);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [liveStatus, setLiveStatus] = useState<"connecting" | "live" | "interrupted">("connecting");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const addMessages = useCallback((incoming: Message[]) => {
    setMessages((prev) => {
      const known = new Set(prev.map((m) => m.id));
      const fresh = incoming.filter((m) => !known.has(m.id));
      if (fresh.length === 0) return prev;
      return [...prev, ...fresh].sort((a, b) => a.created_at.localeCompare(b.created_at));
    });
  }, []);

  useEffect(() => {
    const supabase = createClient();
    let hasConnected = false;

    const channel = supabase
      .channel(`messages:${conversationId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
        (payload) => addMessages([payload.new as Message]),
      )
      .subscribe(async (status) => {
        if (status === "SUBSCRIBED") {
          setLiveStatus("live");
          if (hasConnected) {
            // Reconnected after a drop: catch up on anything sent meanwhile.
            const { data } = await supabase
              .from("messages")
              .select("*")
              .eq("conversation_id", conversationId)
              .order("created_at", { ascending: true })
              .limit(200);
            if (data) addMessages(data);
          }
          hasConnected = true;
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setLiveStatus("interrupted");
        }
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [conversationId, addMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  async function handleSend(imagePath?: string) {
    const trimmed = body.trim();
    if (!trimmed && !imagePath) return;

    setSending(true);
    setError(null);
    const result = await sendMessage({ conversationId, body: trimmed || undefined, imagePath });
    setSending(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }
    addMessages([result.data]);
    setBody("");
  }

  async function handleImagePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setSending(true);
    setError(null);
    const supabase = createClient();
    // Storage object keys reject some characters (spaces, brackets, non-ASCII
    // in phone-camera filenames); keep the extension, sanitize the rest.
    const safeName = file.name.replace(/[^A-Za-z0-9._-]+/g, "_");
    const path = `${organizationId}/${conversationId}/${Date.now()}-${safeName}`;
    const { error: uploadError } = await supabase.storage.from("message-attachments").upload(path, file);

    if (uploadError) {
      setSending(false);
      setError(`Couldn't upload the image: ${uploadError.message}`);
      return;
    }
    await handleSend(path);
  }

  return (
    <div className="flex h-[70vh] flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto px-1 py-2">
        {messages.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            isMine={message.sender_id === currentProfileId}
            senderName={senderNames[message.sender_id] ?? "Unknown"}
          />
        ))}
        <div ref={bottomRef} />
      </div>

      {error && <p className="px-1 text-sm text-status-red">{error}</p>}
      {liveStatus === "interrupted" && (
        <p className="px-1 text-xs text-muted">Live updates interrupted — reconnecting. Your messages still send.</p>
      )}

      {canPost ? (
        <div className="mt-2 flex items-end gap-2 border-t border-border pt-3">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleImagePick}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={sending}
            aria-label="Attach image"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border text-foreground/70 hover:bg-background disabled:opacity-50"
          >
            <ImagePlus size={18} strokeWidth={2} />
          </button>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="Write a message…"
            rows={1}
            className="h-10 flex-1 resize-none rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
          />
          <Button onClick={() => handleSend()} disabled={sending || !body.trim()} aria-label="Send">
            <Send size={16} strokeWidth={2} />
          </Button>
        </div>
      ) : (
        <p className="mt-2 border-t border-border pt-3 text-center text-xs text-muted">
          Only Admin can post in this channel.
        </p>
      )}
    </div>
  );
}

function MessageBubble({
  message,
  isMine,
  senderName,
}: {
  message: Message;
  isMine: boolean;
  senderName: string;
}) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!message.image_url) return;
    let cancelled = false;
    getMessageImageUrl(message.image_url).then((result) => {
      if (!cancelled && result.ok) setImageUrl(result.data.url);
    });
    return () => {
      cancelled = true;
    };
  }, [message.image_url]);

  return (
    <div className={cn("flex flex-col", isMine ? "items-end" : "items-start")}>
      {!isMine && <span className="mb-0.5 px-1 text-xs text-muted">{senderName}</span>}
      <div
        className={cn(
          "max-w-[80%] rounded-2xl px-3 py-2 text-sm",
          isMine ? "bg-primary text-primary-foreground" : "bg-surface border border-border",
        )}
      >
        {message.image_url && (
          <>
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- signed URL, not a static/optimizable asset
              <img src={imageUrl} alt="Attachment" className="mb-1 max-h-64 rounded-lg object-cover" />
            ) : (
              <div className="mb-1 flex h-24 w-40 items-center justify-center rounded-lg bg-background text-xs text-muted">
                Loading image…
              </div>
            )}
          </>
        )}
        {message.body && <p className="whitespace-pre-wrap">{message.body}</p>}
      </div>
      <span className="mt-0.5 px-1 text-[11px] text-muted">
        {new Date(message.created_at).toLocaleString(undefined, {
          hour: "numeric",
          minute: "2-digit",
          month: "short",
          day: "numeric",
        })}
      </span>
    </div>
  );
}
