import { describe, expect, it } from "vitest";
import { conversationDisplayName, messagePreview, otherParticipantName, sortByLastActivity } from "./format";

describe("conversationDisplayName", () => {
  it("uses the other participant's name for a direct conversation", () => {
    expect(
      conversationDisplayName({ type: "direct", department: null, title: null }, "Jane Wanjiru"),
    ).toBe("Jane Wanjiru");
  });

  it("falls back to a generic label for direct with no name given", () => {
    expect(conversationDisplayName({ type: "direct", department: null, title: null })).toBe(
      "Direct message",
    );
  });

  it("prefers the stored title for broadcast/department when present", () => {
    expect(
      conversationDisplayName({ type: "broadcast", department: null, title: "March announcements" }),
    ).toBe("March announcements");
  });

  it("generates a label from the department when title is blank", () => {
    expect(conversationDisplayName({ type: "department", department: "Operations", title: null })).toBe(
      "Operations department",
    );
  });

  it("generates a generic broadcast label when title and department are blank", () => {
    expect(conversationDisplayName({ type: "broadcast", department: null, title: "" })).toBe(
      "All staff broadcast",
    );
  });
});

describe("messagePreview", () => {
  it("returns the body text unchanged when short", () => {
    expect(messagePreview({ body: "Hey, are you around?", image_url: null })).toBe(
      "Hey, are you around?",
    );
  });

  it("truncates long bodies to 80 characters with an ellipsis", () => {
    const long = "a".repeat(120);
    const preview = messagePreview({ body: long, image_url: null });
    expect(preview.length).toBe(80);
    expect(preview.endsWith("…")).toBe(true);
  });

  it("shows an image indicator when there is no body", () => {
    expect(messagePreview({ body: null, image_url: "org/conv/photo.jpg" })).toBe("📷 Image");
  });

  it("returns an empty string when there is neither body nor image", () => {
    expect(messagePreview({ body: null, image_url: null })).toBe("");
  });
});

describe("sortByLastActivity", () => {
  const convo = (id: string, created: string, last: string | null) => ({
    id,
    created_at: created,
    last_message_at: last,
  });

  it("orders by last message time, newest first", () => {
    const sorted = sortByLastActivity([
      convo("old-thread-new-message", "2026-01-01T00:00:00Z", "2026-09-30T10:00:00Z"),
      convo("new-thread-old-message", "2026-09-01T00:00:00Z", "2026-09-02T10:00:00Z"),
    ]);
    expect(sorted.map((c) => c.id)).toEqual(["old-thread-new-message", "new-thread-old-message"]);
  });

  it("falls back to creation time for threads with no messages", () => {
    const sorted = sortByLastActivity([
      convo("empty-older", "2026-09-01T00:00:00Z", null),
      convo("empty-newer", "2026-09-10T00:00:00Z", null),
      convo("active", "2026-01-01T00:00:00Z", "2026-09-05T00:00:00Z"),
    ]);
    expect(sorted.map((c) => c.id)).toEqual(["empty-newer", "active", "empty-older"]);
  });

  it("does not mutate its input", () => {
    const input = [convo("a", "2026-01-01T00:00:00Z", null), convo("b", "2026-02-01T00:00:00Z", null)];
    sortByLastActivity(input);
    expect(input.map((c) => c.id)).toEqual(["a", "b"]);
  });
});

describe("otherParticipantName", () => {
  const people = [
    { profile_id: "me", full_name: "Eve One" },
    { profile_id: "admin", full_name: "Ann Admin" },
  ];

  it("returns the name of the participant who is not the caller", () => {
    expect(otherParticipantName(people, "me")).toBe("Ann Admin");
  });

  it("returns undefined when only the caller is visible", () => {
    expect(otherParticipantName([people[0]], "me")).toBeUndefined();
  });

  it("names a group thread by its title, with a generic fallback", () => {
    expect(conversationDisplayName({ type: "group", department: null, title: "Kickoff team" })).toBe("Kickoff team");
    expect(conversationDisplayName({ type: "group", department: null, title: null })).toBe("Group conversation");
  });
});
