import { describe, expect, it } from "vitest";
import { conversationDisplayName, messagePreview } from "./format";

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
