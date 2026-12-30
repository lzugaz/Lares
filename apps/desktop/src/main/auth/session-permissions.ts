import { secureHttpOrigin as httpOrigin } from "@lares/contracts/network-host";
import type { Session, WebContents } from "electron";

type AppPermissionTarget = {
  webContents: WebContents;
  url: string;
};

/** Install before loading any content, including setup, storage probes and OAuth popups. */
export function installSessionPermissions(
  targetSession: Session,
  getApp: () => AppPermissionTarget | null,
  /** The floating box and Live bar, which may use the microphone and nothing else. */
  getFloating: (contents: WebContents) => AppPermissionTarget | null = () => null,
) {
  function currentApp(contents?: WebContents | null) {
    const app = (contents && getFloating(contents)) ?? getApp();
    if (!app || app.webContents.isDestroyed() || app.webContents.session !== targetSession) {
      return null;
    }
    const origin = httpOrigin(app.url);
    if (origin === null || httpOrigin(app.webContents.getURL()) !== origin) return null;
    return { ...app, origin };
  }

  targetSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const app = currentApp(contents);
    if (
      !app ||
      contents !== app.webContents ||
      !details.isMainFrame ||
      httpOrigin(details.requestingUrl) !== app.origin
    ) {
      callback(false);
      return;
    }

    if (permission === "media") {
      // Dictation needs the microphone, and a video message the camera too. OS consent still
      // applies after this grant.
      const mayUseCamera = !getFloating(contents);
      callback(
        "securityOrigin" in details &&
          httpOrigin(details.securityOrigin) === app.origin &&
          "mediaTypes" in details &&
          (details.mediaTypes?.length ?? 0) > 0 &&
          details.mediaTypes?.every(
            (type) => type === "audio" || (type === "video" && mayUseCamera),
          ) === true,
      );
      return;
    }
    if (getFloating(contents)) return callback(false);
    // Electron asks before any page element fills the screen, so a video cannot without this.
    callback(
      permission === "notifications" ||
        permission === "clipboard-sanitized-write" ||
        permission === "fullscreen",
    );
  });

  // "Share screen" in a call: the app's own page, from a click, may share a screen. macOS shows
  // its own picker where it has one; otherwise the main screen is offered. No audio.
  targetSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      const app = currentApp();
      if (
        !app ||
        request.frame !== app.webContents.mainFrame ||
        httpOrigin(request.securityOrigin) !== app.origin ||
        !request.videoRequested ||
        request.audioRequested ||
        !request.userGesture
      ) {
        callback({});
        return;
      }
      void import("electron")
        .then(({ desktopCapturer }) =>
          desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } }),
        )
        .then(([screen]) => callback(screen ? { video: screen } : {}))
        .catch(() => callback({}));
    },
    { useSystemPicker: true },
  );

  targetSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const app = currentApp(contents);
    if (!app || httpOrigin(requestingOrigin) !== app.origin) return false;
    if (
      (details.embeddingOrigin !== undefined &&
        httpOrigin(details.embeddingOrigin) !== app.origin) ||
      (details.securityOrigin !== undefined && httpOrigin(details.securityOrigin) !== app.origin)
    ) {
      return false;
    }

    // Electron can check notifications without a WebContents. Require both origins;
    // never extend this origin-only exception to capture, clipboard or other permissions.
    if (contents === null) {
      return permission === "notifications" && httpOrigin(details.embeddingOrigin) === app.origin;
    }
    if (
      contents !== app.webContents ||
      !details.isMainFrame ||
      httpOrigin(details.requestingUrl) !== app.origin
    ) {
      return false;
    }

    if (permission === "media") {
      return (
        details.mediaType === "audio" || (details.mediaType === "video" && !getFloating(contents))
      );
    }
    if (getFloating(contents)) return false;
    return permission === "notifications" || permission === "clipboard-sanitized-write";
  });
}
