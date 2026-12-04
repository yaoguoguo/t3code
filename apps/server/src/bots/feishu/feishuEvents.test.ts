import { describe, expect, it } from "vite-plus/test";
import { messageText, parseEvent, shouldReceive } from "./feishuEvents.ts";

const envelope = {
  schema: "2.0",
  header: { event_type: "im.message.receive_v1", event_id: "event", app_id: "app" },
  event: {
    sender: { sender_type: "user", sender_id: { open_id: "sender" } },
    message: {
      chat_type: "group",
      chat_id: "chat",
      message_id: "message",
      message_type: "text",
      content: '{"text":"@_user_1 hello"}',
      mentions: [{ id: { open_id: "bot" } }],
    },
  },
};

describe("Feishu events", () => {
  it("routes group messages only when the required Bot is mentioned", () => {
    const event = parseEvent(envelope);
    expect(event?._tag).toBe("message");
    if (event?._tag !== "message") throw new Error("Expected a message");
    expect(event.text).toBe("hello");
    expect(shouldReceive(event, true, "bot")).toBe(true);
    expect(shouldReceive(event, true, "other")).toBe(false);
    expect(shouldReceive(event, true, null)).toBe(true);
    expect(shouldReceive({ ...event, senderType: "app" }, false, null)).toBe(false);
  });

  it("extracts direct and localized posts and labels non-text messages", () => {
    const post = { title: "Update", content: [[{ tag: "text", text: "Hello" }]] };
    expect(messageText("post", JSON.stringify(post))).toBe("Update\nHello");
    expect(messageText("post", JSON.stringify({ zh_cn: post }))).toBe("Update\nHello");
    expect(messageText("image", '{"image_key":"private"}')).toBe("[Feishu image message]");
  });
});
