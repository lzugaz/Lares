// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLoadRetry } from "./use-load-retry";

vi.mock("../platform/app-foreground", () => ({ useAppForeground: () => true }));

afterEach(() => vi.useRealTimers());

describe("useLoadRetry", () => {
  it("reads again with growing waits until one succeeds or the screen goes away", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    let succeedOn = 3;
    const read = vi.fn<() => Promise<boolean>>();
    function Probe() {
      const [failed, setFailed] = useState(true);
      read.mockImplementation(async () => {
        const ok = read.mock.calls.length >= succeedOn;
        if (ok) setFailed(false);
        return ok;
      });
      useLoadRetry(failed, read);
      return null;
    }
    const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const mount = async () => {
      const root = createRoot(document.createElement("div"));
      await act(async () => root.render(<Probe />));
      return root;
    };

    const recovered = await mount();
    await wait(1_999);
    expect(read).toHaveBeenCalledTimes(0);
    await wait(1);
    await wait(5_000);
    await wait(15_000);
    expect(read).toHaveBeenCalledTimes(3);
    await wait(60_000);
    expect(read).toHaveBeenCalledTimes(3);
    await act(async () => recovered.unmount());

    read.mockClear();
    succeedOn = Number.POSITIVE_INFINITY;
    const left = await mount();
    await wait(2_000);
    await wait(1_000);
    await act(async () => left.unmount());
    await wait(60_000);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
