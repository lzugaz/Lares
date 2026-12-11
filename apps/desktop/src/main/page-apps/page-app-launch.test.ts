import { describe, expect, it } from "vitest";
import { launchedPageAppId, launcherExecutable, pageAppArgument } from "./page-app-launch.js";

describe("launchedPageAppId", () => {
  it("reads the app a launcher started on Windows and Linux", () => {
    const argv = ["C:\\Lares\\Lares.exe", pageAppArgument("app_1-B")];
    expect(launchedPageAppId(argv, "win32")).toBe("app_1-B");
    expect(launchedPageAppId(argv, "linux")).toBe("app_1-B");
  });

  it("starts Lares itself on macOS and for an id that is not plain", () => {
    expect(launchedPageAppId(["Lares", "--page-app=app1"], "darwin")).toBeNull();
    expect(launchedPageAppId(["lares", "--page-app=../app1"], "linux")).toBeNull();
    expect(launchedPageAppId(["lares", "--page-app="], "linux")).toBeNull();
    expect(launchedPageAppId(["lares"], "win32")).toBeNull();
  });
});

describe("launcherExecutable", () => {
  it("runs the AppImage when there is one, otherwise Lares's own executable", () => {
    expect(launcherExecutable({ APPIMAGE: "/home/a/Lares.AppImage" }, "/tmp/.mount/lares")).toBe(
      "/home/a/Lares.AppImage",
    );
    expect(launcherExecutable({}, "/opt/lares/lares")).toBe("/opt/lares/lares");
  });
});
