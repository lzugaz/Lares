import { describe, expect, it } from "vitest";
import { nextWaitingReminderAt, quietHoursEnd } from "./waiting-reminders.js";

const since = new Date("2030-03-01T09:00:00.000Z");
const minutes = (count: number) => new Date(since.getTime() + count * 60_000);

describe("waiting follow-up times", () => {
  it("follows up after 30 minutes, 4 hours and a day, then stops", () => {
    const at = (sent: number) => nextWaitingReminderAt({ since, sent, now: since });
    expect([at(0), at(1), at(2), at(3)]).toEqual([minutes(30), minutes(240), minutes(1440), null]);
  });

  it("follows up twice on a takeover, inside its 30 minutes", () => {
    const at = (sent: number) => nextWaitingReminderAt({ since, sent, now: since, takeover: true });
    expect([at(0), at(1), at(2)]).toEqual([minutes(10), minutes(20), null]);
  });

  it("skips times already past instead of sending them in a burst", () => {
    expect(nextWaitingReminderAt({ since, sent: 1, now: minutes(600) })).toEqual(minutes(1440));
  });
});

describe("quiet hours", () => {
  const at = (time: string) => new Date(`2030-03-01T${time}:00.000Z`);

  it("runs from 22:00 to 08:00 where the person is", () => {
    expect(quietHoursEnd(at("21:59"), "UTC")).toBeNull();
    expect(quietHoursEnd(at("22:00"), "UTC")).toEqual(new Date("2030-03-02T08:00:00.000Z"));
    expect(quietHoursEnd(at("07:30"), "UTC")).toEqual(at("08:00"));
    expect(quietHoursEnd(at("08:00"), "UTC")).toBeNull();
    // 23:00 in Tokyo.
    expect(quietHoursEnd(at("14:00"), "Asia/Tokyo")).toEqual(at("23:00"));
  });

  it("does not guess without a usable time zone", () => {
    expect(quietHoursEnd(at("23:00"), null)).toBeNull();
    expect(quietHoursEnd(at("23:00"), "Not/AZone")).toBeNull();
  });
});
