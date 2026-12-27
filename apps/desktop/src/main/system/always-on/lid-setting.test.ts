import { describe, expect, it } from "vitest";
import { createLidSetting, LID_RECORDS_KEY } from "./lid-setting.js";
import type { RunTool } from "./windows-tools.js";

const BALANCED = "381b4222-f694-41f0-9685-ff5bb260df2e";
const SAVER = "a1841308-3541-4fab-bc81-f71556f20b4a";

/** Just enough of `powercfg` and `reg`, answering in German so no English word is relied on. */
function windows() {
  const state = {
    active: BALANCED,
    ac: new Map([
      [BALANCED, 1],
      [SAVER, 2],
    ]),
    records: new Map<string, number>(),
    policy: undefined as number | undefined,
    refuses: false,
  };
  const hex = (value: number) => `0x${value.toString(16).padStart(8, "0")}`;
  const run: RunTool = async (tool, args) => {
    if (tool === "reg") {
      const [verb, key, , name, , , , data] = args;
      if (verb === "add") state.records.set(name!, Number(data));
      else if (verb === "delete") state.records.delete(name!);
      else if (key === LID_RECORDS_KEY) {
        return [...state.records]
          .map(([plan, value]) => `    ${plan}    REG_DWORD    ${hex(value)}`)
          .join("\r\n");
      } else {
        if (state.policy === undefined) throw new Error("not found");
        return `    ACSettingIndex    REG_DWORD    ${hex(state.policy)}\r\n`;
      }
      return "";
    }
    const [verb, plan, , , value] = args;
    if (verb === "/getactivescheme") return `GUID des Energieschemas: ${state.active}  (x)`;
    if (verb === "/list") return [...state.ac.keys()].join("\r\n");
    if (verb === "/setactive") state.active = plan!;
    else if (!state.ac.has(plan!)) throw new Error("no such plan");
    else if (verb === "/qh")
      return `  Index: ${hex(state.ac.get(plan!)!)}\r\n  Index: ${hex(3)}\r\n`;
    else if (verb === "/setacvalueindex") {
      if (state.refuses) throw new Error("access denied");
      state.ac.set(plan!, Number(value));
    }
    return "";
  };
  return { state, lid: createLidSetting(run) };
}

describe("lid setting", () => {
  it("sets do nothing while plugged in and puts each plan's own value back", async () => {
    const { state, lid } = windows();
    expect(await lid.keep(true)).toBe("kept");
    state.active = SAVER;
    expect(await lid.keep(false)).toBe("kept");
    expect([...state.ac.values()]).toEqual([0, 0]);
    expect(await lid.restore()).toBe(true);
    expect([...state.ac.values()]).toEqual([1, 2]);
    expect(state.records.size).toBe(0);
    // Restoring a plan that is not in use never switches to it.
    expect(state.active).toBe(SAVER);
  });

  it("leaves a change the person made afterwards", async () => {
    const { state, lid } = windows();
    await lid.keep(true);
    state.ac.set(BALANCED, 3);
    expect(await lid.keep(false)).toBe("changed");
    await lid.restore();
    expect(state.ac.get(BALANCED)).toBe(3);
  });

  it("records nothing where the person already chose do nothing", async () => {
    const { state, lid } = windows();
    state.ac.set(BALANCED, 0);
    expect(await lid.keep(true)).toBe("kept");
    await lid.restore();
    expect(state.ac.get(BALANCED)).toBe(0);
  });

  it("finishes a change that was cut off after it was recorded", async () => {
    const { state, lid } = windows();
    state.records.set(BALANCED, 1);
    expect(await lid.keep(false)).toBe("kept");
    await lid.restore();
    expect(state.ac.get(BALANCED)).toBe(1);
  });

  it("says when a policy or a permission refuses the change", async () => {
    const refused = windows();
    refused.state.refuses = true;
    expect(await refused.lid.keep(true)).toBe("refused");
    expect(refused.state.records.size).toBe(0);

    const managed = windows();
    managed.state.policy = 1;
    expect(await managed.lid.keep(true)).toBe("refused");
    expect(managed.state.ac.get(BALANCED)).toBe(1);
  });

  it("forgets a deleted plan and keeps the record of one it could not restore", async () => {
    const { state, lid } = windows();
    await lid.keep(true);
    state.refuses = true;
    expect(await lid.restore()).toBe(false);
    expect(state.records.size).toBe(1);
    state.ac.delete(BALANCED);
    expect(await lid.restore()).toBe(true);
    expect(state.records.size).toBe(0);
  });
});
