import { describe, expect, it } from "vite-plus/test";
import {
  isAllowedActor,
  issueFromEvent,
  matchesTeam,
  parseEvent,
  triggerFor,
} from "./linearEvents.ts";

const triggers = {
  triggerMention: true,
  mentionHandle: "Scout",
  triggerLabel: "bot:scout",
  triggerOnIssueCreated: true,
  triggerOnAssigned: true,
  triggerOnStateChanged: true,
};
const actor = { id: "Alice", email: "Alice@example.com" };
const issue = {
  id: "issue-id",
  identifier: "ENG-17",
  team: { key: "ENG" },
  labels: [{ id: "label-id", name: "BOT:Scout" }],
};
const comment = (body: string) =>
  parseEvent({ action: "create", type: "Comment", data: { id: "comment", issue, body }, actor })!;
const created = (data: object) => parseEvent({ action: "create", type: "Issue", data })!;
const updated = (data: object, updatedFrom: object) =>
  parseEvent({ action: "update", type: "Issue", data, updatedFrom })!;

describe("Linear events", () => {
  it("matches configured handles and Bot names at boundaries in prose", () => {
    expect(triggerFor(comment("Please **@SCOUT**, review."), triggers, "The Bot")).toBe("mention");
    expect(triggerFor(comment("(@The Bot) review"), triggers, "The Bot")).toBe("mention");
    expect(
      triggerFor(comment("x@scout.com @scouting @scout-next"), triggers, "The Bot"),
    ).toBeUndefined();
    expect(
      triggerFor(comment("~~@other~~ `@Scout`\n\n~~~js\n@Scout\n~~~"), triggers, "The Bot"),
    ).toBeUndefined();
  });

  it("fires a label only when present on creation or newly added on update", () => {
    expect(triggerFor(created(issue), triggers, "Bot")).toBe("label");
    expect(triggerFor(updated(issue, { labelIds: [] }), triggers, "Bot")).toBe("label");
    expect(triggerFor(updated(issue, { labelIds: ["label-id"] }), triggers, "Bot")).toBeUndefined();
    expect(
      triggerFor(updated(issue, { labels: [{ name: "bot:scout" }] }), triggers, "Bot"),
    ).toBeUndefined();
    expect(triggerFor(updated(issue, { title: "Old" }), triggers, "Bot")).toBeUndefined();
  });

  it("distinguishes new issue, assignee change and state change", () => {
    const data = { ...issue, labels: [], assigneeId: "a", stateId: "s" };
    expect(triggerFor(created(data), triggers, "Bot")).toBe("issue_created");
    expect(triggerFor(updated(data, { assigneeId: null }), triggers, "Bot")).toBe("assigned");
    expect(triggerFor(updated(data, { stateId: "old" }), triggers, "Bot")).toBe("state_changed");
    expect(
      triggerFor(updated(data, { assigneeId: "a", stateId: "s" }), triggers, "Bot"),
    ).toBeUndefined();
  });

  it("matches team keys and allowlisted Linear IDs or emails case-insensitively", () => {
    expect(matchesTeam("ENG", ["eng"])).toBe(true);
    expect(matchesTeam(null, ["ENG"])).toBe(false);
    expect(isAllowedActor(actor, "allowlist", ["ALICE"])).toBe(true);
    expect(isAllowedActor(actor, "allowlist", ["alice@EXAMPLE.com"])).toBe(true);
    expect(isAllowedActor(null, "allowlist", ["alice"])).toBe(false);
    expect(isAllowedActor(null, "everyone", [])).toBe(true);
  });

  it("uses the team prefix of an identifier when the Issue webhook omits the team object", () => {
    expect(issueFromEvent(created({ id: "issue-id", identifier: "WEB-APP-123" }))?.teamKey).toBe(
      "WEB-APP",
    );
  });
});
