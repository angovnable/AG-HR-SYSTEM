"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Ban, ImagePlus, Send, Trash2 } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { deleteMessageForEveryone, getMessageImageUrl, sendMessage } from "@/lib/messaging/actions";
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

  // Merge by id: a message that is already on screen is REPLACED by the
  // incoming copy, so a "Delete for everyone" (an UPDATE) or a catch-up fetch
  // after a reconnect turns the bubble into its tombstone instead of being
  // ignored as "already known".
  const addMessages = useCallback((incoming: Message[]) => {
    setMessages((prev) => {
      const byId = new Map(prev.map((m) => [m.id, m]));
      let changed = false;
      for (const m of incoming) {
        const existing = byId.get(m.id);
        if (!existing || existing.deleted_at !== m.deleted_at) changed = true;
        byId.set(m.id, m);
      }
      if (!changed) return prev;
      return [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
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
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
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
    <div className="flex h-[70dvh] flex-col">
      <div className="flex-1 space-y-3 overflow-y-auto px-1 py-2">
        {messages.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            isMine={message.sender_id === currentProfileId}
            senderName={senderNames[message.sender_id] ?? "Unknown"}
            onDeleted={(id) =>
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === id ? { ...m, body: null, image_url: null, deleted_at: new Date().toISOString() } : m,
                ),
              )
            }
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
            className="h-10 flex-1 resize-none rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-accent"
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
  onDeleted,
}: {
  message: Message;
  isMine: boolean;
  senderName: string;
  onDeleted: (id: string) => void;
}) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const isDeleted = !!message.deleted_at;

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

  async function handleDelete() {
    setDeleting(true);
    setDeleteError(null);
    const result = await deleteMessageForEveryone(message.id);
    setDeleting(false);
    if (!result.ok) {
      setDeleteError(result.error);
      return;
    }
    setConfirming(false);
    onDeleted(message.id);
  }

  return (
    <div className={cn("flex flex-col", isMine ? "items-end" : "items-start")}>
      {!isMine && <span className="mb-0.5 px-1 text-xs text-muted">{senderName}</span>}
      {isDeleted ? (
        <div className="flex max-w-[80%] items-center gap-1.5 rounded-2xl border border-dashed border-border px-3 py-2 text-sm italic text-muted">
          <Ban size={14} strokeWidth={2} />
          {isMine ? "You deleted this message" : "This message was deleted"}
        </div>
      ) : (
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
      )}
      <div className="mt-0.5 flex items-center gap-2 px-1 text-[11px] text-muted">
        <span>
          {new Date(message.created_at).toLocaleString(undefined, {
            hour: "numeric",
            minute: "2-digit",
            month: "short",
            day: "numeric",
          })}
        </span>
        {isMine && !isDeleted && !confirming && (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            aria-label="Delete message"
            className="flex items-center gap-1 rounded px-1 py-0.5 hover:text-status-red"
          >
            <Trash2 size={12} strokeWidth={2} />
            Delete
          </button>
        )}
      </div>
      {confirming && !isDeleted && (
        <div className="mt-1 max-w-[80%] rounded-lg border border-border bg-surface p-2 text-xs shadow-sm">
          <p className="mb-2 text-foreground">Delete for everyone? This removes it for you and the other person.</p>
          {deleteError && <p className="mb-2 text-status-red">{deleteError}</p>}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                setDeleteError(null);
              }}
              disabled={deleting}
              className="rounded-md border border-border px-2.5 py-1.5 font-medium text-foreground/80 hover:bg-background disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={deleting}
              className="rounded-md bg-status-red px-2.5 py-1.5 font-medium text-white disabled:opacity-50"
            >
              {deleting ? "Deleting…" : "Delete for everyone"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
