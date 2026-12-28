import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dockerDownloadUrl, runDocker } from "../docker-cli.js";
import { DOCKER_PUBLISHER, INSTALLER_SCRIPT, powershellEnv } from "./windows.js";

it("never accepts Docker's terms and keeps paths out of the script", () => {
  expect(INSTALLER_SCRIPT).not.toContain("accept-license");
  // A double quote would be rewritten on its way through the command line.
  expect(INSTALLER_SCRIPT).not.toContain('"');
  expect(powershellEnv({ PSModulePath: "seven", Path: "p" }, { A: "1" })).toEqual({
    Path: "p",
    A: "1",
  });
});

/** The real script on real Windows; it only ever checks here, and runs nothing it is given. */
describe.runIf(process.platform === "win32")("installer signature check on Windows", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "docker-signature-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function verify(file: string, publisher: string) {
    const system = process.env.SystemRoot ?? "C:\\Windows";
    const result = await runDocker(
      path.join(system, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-Command", INSTALLER_SCRIPT],
      {
        cwd: root,
        env: powershellEnv(process.env, {
          LARES_INSTALLER: file,
          LARES_PUBLISHER: publisher,
          LARES_VERIFY_ONLY: "1",
        }),
        timeoutMs: 120_000,
      },
    );
    return result.stdout.trim();
  }

  // Node's own executable carries its publisher's signature.
  it("trusts a signed file only for its own publisher, and no unsigned file", async () => {
    const unsigned = path.join(root, "unsigned.exe");
    await writeFile(unsigned, "MZ not signed");
    expect(await verify(process.execPath, "OpenJS Foundation")).toBe("trusted");
    expect(await verify(process.execPath, DOCKER_PUBLISHER)).toBe("untrusted");
    expect(await verify(unsigned, DOCKER_PUBLISHER)).toBe("untrusted");
  }, 300_000);

  // Set by CI: the download host and Docker's signer name, checked without running the file.
  it.runIf(process.env.LARES_CHECK_DOCKER_DOWNLOAD === "1")(
    "trusts the installer Docker serves today",
    async () => {
      const response = await fetch(dockerDownloadUrl("win32", "x64"), { redirect: "error" });
      expect(response.status).toBe(200);
      const file = path.join(root, "installer.exe");
      const handle = await open(file, "w");
      try {
        for await (const chunk of response.body ?? []) await handle.writeFile(chunk);
      } finally {
        await handle.close();
      }
      expect(await verify(file, DOCKER_PUBLISHER)).toBe("trusted");
    },
    600_000,
  );
});
