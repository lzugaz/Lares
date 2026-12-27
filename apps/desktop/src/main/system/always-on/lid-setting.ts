import { bestEffort } from "@lares/logging";
import type { RunTool } from "./windows-tools.js";

/** What closing the lid does while plugged in. Only the AC value is ever written. */
const LID = ["SUB_BUTTONS", "LIDACTION"];
const DO_NOTHING = 0;
const POLICY_KEY =
  "HKLM\\SOFTWARE\\Policies\\Microsoft\\Power\\PowerSettings\\5ca83367-6e45-459f-a27b-476b1d01c936";
/**
 * The value each power plan had, in the registry so it survives a lost settings file. `APPLIED`
 * marks a plan whose change went through.
 */
export const LID_RECORDS_KEY = "HKCU\\Software\\Lares\\AlwaysOn\\Lid";
const APPLIED = 0x100;
const GUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;

/**
 * `kept`: closing the lid leaves the computer awake. `refused`: a policy or permission stopped
 * the change. `changed`: the person set it back themselves, which wins.
 */
export type LidResult = "kept" | "refused" | "changed";

export interface LidSetting {
  /** Applies to the active power plan. `force` when the person has just turned the switch on. */
  keep(force: boolean): Promise<LidResult>;
  /** Puts back every plan still holding our value. False when one could not be. */
  restore(): Promise<boolean>;
}

export function createLidSetting(run: RunTool): LidSetting {
  async function activePlan() {
    const plan = GUID.exec(await run("powercfg", ["/getactivescheme"]))?.[0];
    if (!plan) throw new Error("No active power plan");
    return plan.toLowerCase();
  }

  /** `powercfg`'s words are translated, but the AC and DC values are always its last two numbers. */
  async function acValue(plan: string) {
    const output = await run("powercfg", ["/qh", plan, ...LID]);
    const value = output.match(/0x[0-9a-f]{8}/gi)?.at(-2);
    if (value === undefined) throw new Error("No lid action in the power plan");
    return Number(value);
  }

  /** `reg query` fails when the key is absent, which reads as nothing there. */
  async function numbers(args: string[]): Promise<Array<[string, number]>> {
    const output = await run("reg", ["query", ...args]).catch(() => "");
    return [...output.matchAll(/^\s+(\S+)\s+REG_DWORD\s+(0x[0-9a-f]+)\s*$/gim)].map((match) => [
      match[1]!.toLowerCase(),
      Number(match[2]),
    ]);
  }

  const records = () => numbers([LID_RECORDS_KEY]);
  const record = (plan: string, value: number) =>
    run("reg", ["add", LID_RECORDS_KEY, "/v", plan, "/t", "REG_DWORD", "/d", `${value}`, "/f"]);
  const forget = (plan: string) => run("reg", ["delete", LID_RECORDS_KEY, "/v", plan, "/f"]);

  async function write(plan: string, value: number) {
    await run("powercfg", ["/setacvalueindex", plan, ...LID, `${value}`]);
    // A change to the plan in use takes effect when it is activated again; never switch plans.
    if ((await activePlan()) === plan) await run("powercfg", ["/setactive", plan]);
    if ((await acValue(plan)) !== value) throw new Error("The lid action did not change");
  }

  return {
    async keep(force) {
      const plan = await activePlan();
      // A group policy overrides whatever the plan says.
      const policy = (await numbers([POLICY_KEY, "/v", "ACSettingIndex"]))[0]?.[1];
      if (policy !== undefined) return policy === DO_NOTHING ? "kept" : "refused";
      const value = await acValue(plan);
      if (value === DO_NOTHING) return "kept";
      const saved = (await records()).find(([name]) => name === plan)?.[1];
      if (!force && saved !== undefined && saved & APPLIED) return "changed";
      try {
        await record(plan, value);
        await write(plan, DO_NOTHING);
      } catch {
        await bestEffort("forget the unused lid record", forget(plan));
        return "refused";
      }
      await record(plan, value | APPLIED);
      return "kept";
    },
    async restore() {
      let restored = true;
      for (const [plan, saved] of await records()) {
        try {
          if ((await acValue(plan)) === DO_NOTHING) await write(plan, saved & ~APPLIED);
          await forget(plan);
        } catch {
          // A plan that was deleted took its setting with it.
          const plans = await bestEffort("list power plans", run("powercfg", ["/list"]));
          if (plans !== undefined && !plans.toLowerCase().includes(plan)) await forget(plan);
          else restored = false;
        }
      }
      return restored;
    },
  };
}
