"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { RecipientPicker } from "@/components/recipients/recipient-picker";
import { sendBulkMessage } from "@/lib/messaging/actions";
import { createClient } from "@/lib/supabase/client";
import { MAX_RECIPIENTS, describeSelection, type Recipient } from "@/lib/recipients/selection";

const IMAGE_LIMIT_BYTES = 5 * 1024 * 1024;

/**
 * FR-MSG-06..10 — compose once, send to many. Two steps (compose, then a
 * confirmation that states exactly how many people will receive it and how
 * replies behave) so a department-wide send is never one click away.
 */
export function BulkMessageForm({
  organizationId,
  recipients,
  departments,
  workLocations,
}: {
  organizationId: string;
  recipients: Recipient[];
  departments: { id: string; name: string }[];
  workLocations: { id: string; name: string }[];
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [selected, setSelected] = useState<string[]>([]);
  const [body, setBody] = useState("");
  const [image, setImage] = useState<File | null>(null);
  const [uploadedPath, setUploadedPath] = useState<string | null>(null);
  const [asGroup, setAsGroup] = useState(false);
  const [groupTitle, setGroupTitle] = useState("");
  const [step, setStep] = useState<"compose" | "confirm">("compose");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const byId = new Map(recipients.map((r) => [r.id, r]));
  const names = selected.map((id) => byId.get(id)?.full_name).filter((n): n is string => Boolean(n));

  function handleReview(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (selected.length === 0) return setError("Choose at least one recipient.");
    if (selected.length > MAX_RECIPIENTS) {
      return setError(`You can message at most ${MAX_RECIPIENTS} people at once — remove ${selected.length - MAX_RECIPIENTS}.`);
    }
    if (!body.trim() && !image) return setError("Write a message or attach an image.");
    if (asGroup && !groupTitle.trim()) return setError("Give the group conversation a name.");
    setStep("confirm");
  }

  function handlePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("Choose an image file.");
    if (file.size > IMAGE_LIMIT_BYTES) return setError("That image is over 5 MB.");
    setError(null);
    setImage(file);
    setUploadedPath(null); // a different file needs a fresh upload
  }

  async function handleSend() {
    setSending(true);
    setError(null);

    // One upload, referenced by every message (FR-MSG-10). Re-used if a
    // previous attempt uploaded it but the send itself failed.
    let imagePath = uploadedPath;
    if (image && !imagePath) {
      const safeName = image.name.replace(/[^A-Za-z0-9._-]+/g, "_");
      const path = `${organizationId}/bulk/${Date.now()}-${safeName}`;
      const { error: uploadError } = await createClient().storage.from("message-attachments").upload(path, image);
      if (uploadError) {
        setSending(false);
        setStep("compose");
        return setError(`Couldn't upload the image: ${uploadError.message}`);
      }
      imagePath = path;
      setUploadedPath(path);
    }

    const result = await sendBulkMessage({
      recipientIds: selected,
      body,
      imagePath: imagePath ?? undefined,
      asGroup,
      groupTitle: asGroup ? groupTitle : undefined,
      selectionSummary: describeSelection(selected, recipients, departments),
    });
    setSending(false);

    if (!result.ok) {
      setStep("compose");
      return setError(result.error);
    }
    if (result.data.mode === "group" && result.data.conversationId) {
      router.push(`/admin/messages/${result.data.conversationId}`);
    } else {
      router.push(`/admin/messages?sent=${result.data.recipientCount}`);
    }
    router.refresh();
  }

  if (step === "confirm") {
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-semibold">
          Send to {selected.length} {selected.length === 1 ? "person" : "people"}?
        </h2>
        <p className="text-sm text-muted">
          {names.slice(0, 8).join(", ")}
          {names.length > 8 ? ` and ${names.length - 8} more` : ""}
        </p>
        <div className="whitespace-pre-wrap rounded-lg border border-border bg-background p-3 text-sm">
          {body.trim() || <span className="text-muted">(image only)</span>}
          {image && <p className="mt-2 text-xs text-muted">Attachment: {image.name}</p>}
        </div>
        <p className="rounded-lg bg-status-amber-bg px-3 py-2 text-sm">
          {asGroup
            ? `This starts one group conversation “${groupTitle.trim()}”. Everyone in it can see each other and read all replies.`
            : "Each person gets this in their own private conversation with you. They cannot see who else received it, and replies stay private."}
        </p>
        {error && <p role="alert" className="text-sm text-status-red">{error}</p>}
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setStep("compose")} disabled={sending}>
            Back
          </Button>
          <Button onClick={handleSend} loading={sending}>
            Send to {selected.length}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleReview} className="space-y-5">
      {error && (
        <p role="alert" className="rounded-lg bg-status-red-bg px-3 py-2 text-sm text-status-red">
          {error}
        </p>
      )}

      <div>
        <p className="mb-1.5 text-sm font-medium">Recipients</p>
        <RecipientPicker
          recipients={recipients}
          departments={departments}
          workLocations={workLocations}
          value={selected}
          onChange={setSelected}
        />
      </div>

      <div>
        <Label htmlFor="bulkBody">Message</Label>
        <textarea
          id="bulkBody"
          rows={4}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus:border-primary"
        />
        <div className="mt-2 flex items-center gap-2">
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handlePick} />
          <Button type="button" variant="secondary" onClick={() => fileInputRef.current?.click()}>
            <ImagePlus size={16} />
            Attach image
          </Button>
          {image && (
            <span className="inline-flex items-center gap-1 text-sm">
              {image.name}
              <button
                type="button"
                aria-label="Remove image"
                onClick={() => {
                  setImage(null);
                  setUploadedPath(null);
                }}
                className="rounded p-0.5 hover:bg-background"
              >
                <X size={14} />
              </button>
            </span>
          )}
        </div>
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">How should replies work?</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="delivery" checked={!asGroup} onChange={() => setAsGroup(false)} className="mt-1" />
          <span>
            <span className="font-medium">Separate private conversations</span> (recommended)
            <span className="block text-xs text-muted">Each person replies only to you.</span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="delivery" checked={asGroup} onChange={() => setAsGroup(true)} className="mt-1" />
          <span>
            <span className="font-medium">One group conversation</span>
            <span className="block text-xs text-muted">Everyone sees everyone&apos;s replies.</span>
          </span>
        </label>
        {asGroup && (
          <div>
            <Label htmlFor="groupTitle">Group name</Label>
            <Input id="groupTitle" value={groupTitle} maxLength={120} onChange={(e) => setGroupTitle(e.target.value)} />
          </div>
        )}
      </fieldset>

      <Button type="submit" className="w-full">
        Review
      </Button>
    </form>
  );
}
