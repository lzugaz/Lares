import { DEFAULT_COMPUTER_SCREEN } from "@lares/core";
import type { ComputerProviderDefinition } from "../../../computers/computer-provider-descriptor.js";

export const fakeComputer: ComputerProviderDefinition = {
  capabilities: {
    terminal: true,
    inPlaceUpdate: true,
    nativeShell: false,
    runsOnUserMachine: false,
    runsLocally: true,
    screen: DEFAULT_COMPUTER_SCREEN,
    serverHomeMount: "never",
    serverOwnsStoredTeamHome: false,
    storedHomeIsBackup: false,
  },
  async create() {
    const { FakeSandboxProvider } = await import("./fake-sandbox.js");
    return new FakeSandboxProvider();
  },
};
