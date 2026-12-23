import { describe, expect, it } from "vitest";
import { activityStep } from "./pi-activity-step.js";

const step = (name: string, args: unknown) => activityStep(name, args, undefined, []);

describe("activityStep", () => {
  it("names a file, a site and a search, and nothing around them", () => {
    expect(step("write_file", { path: "/home/user/private/report.md" })).toEqual({
      action: "write_file",
      subject: "report.md",
    });
    expect(step("web_fetch", { url: "https://www.example.com/a?token=abc" })).toEqual({
      action: "read_page",
      subject: "example.com",
    });
    expect(step("web_search", { query: "train times" })).toEqual({
      action: "web_search",
      subject: "train times",
    });
  });

  it("carries no command, tool id or unknown argument", () => {
    expect(step("shell", { command: "curl -H 'x: secret'" })).toEqual({ action: "command" });
    expect(step("mcp__abc123__do_thing", { id: "abc" })).toEqual({ action: "app" });
    expect(step("mcp__abc123__list_events_calendar", {})).toEqual({ action: "read_calendar" });
  });
});
