import { expect, test } from "@playwright/test";
import { captureScreenshot, completeOnboarding, signup } from "../helpers/helpers";

test.use({
  permissions: ["camera", "microphone"],
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

test("records a video from the camera, sends it, and lets the camera go", async ({
  page,
}, testInfo) => {
  await page.addInitScript(() => {
    const opened: MediaStreamTrack[] = [];
    Object.assign(window, { openedTracks: opened });
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await open(constraints);
      opened.push(...stream.getTracks());
      return stream;
    };
  });
  const live = () =>
    page.evaluate(() =>
      (window as unknown as { openedTracks: MediaStreamTrack[] }).openedTracks
        .filter((track) => track.readyState === "live")
        .map((track) => track.kind),
    );
  await signup(page, `record-${Date.now()}@lares.test`, "password12", "Video Recorder");
  await completeOnboarding(page);

  await page.getByRole("button", { name: "Record video", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Record video" });
  await expect(dialog.getByRole("button", { name: "Record", exact: true })).toBeEnabled();
  // Nothing listens before Record is pressed.
  expect(await live()).toEqual(["video"]);
  await captureScreenshot(page, testInfo, "video-recorder-ready");

  await dialog.getByRole("button", { name: "Record", exact: true }).click();
  await expect(dialog.getByRole("timer")).toHaveText("0:02");
  await dialog.getByRole("button", { name: "Stop" }).click();
  await expect(dialog.getByRole("button", { name: "Send" })).toBeVisible();
  await expect.poll(live).toEqual([]);
  // The take itself plays here, not the camera that has been let go.
  await expect(dialog.locator("video")).toHaveJSProperty("videoWidth", 1280);
  await captureScreenshot(page, testInfo, "video-recorder-taken");

  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Play video-/ }).first()).toBeVisible();

  await page.getByRole("button", { name: "Record video", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "Record", exact: true })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect.poll(live).toEqual([]);
});
