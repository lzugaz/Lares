// @vitest-environment jsdom

import type { DesktopPhoneAccessState, LaresDesktop } from "@lares/contracts";
import { flush } from "@lares/core/test-async";
import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient } from "@tanstack/react-query";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createQueryRoot as createRoot } from "../../lib/query/query-root.test-support";
import { PhonePairingSettings } from "./PhonePairingSettings";

const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const copyText = vi.hoisted(() => vi.fn(async () => true));

vi.mock("@lares/ui-web", () => ({
  SectionHeading: ({ children }: { children?: ReactNode }) => <h3>{children}</h3>,
  toast: { success: toastSuccess, error: toastError },
  useCopyText: () => [false, copyText],
  Button: ({
    variant: _variant,
    size: _size,
    ...props
  }: ComponentProps<"button"> & { variant?: string; size?: string }) => <button {...props} />,
  Input: ({ size: _size, ...props }: Omit<ComponentProps<"input">, "size"> & { size?: string }) => (
    <input {...props} />
  ),
  FieldError: ({ children }: { children?: ReactNode }) => <p role="alert">{children}</p>,
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(" "),
  Label: ({ htmlFor, children, ...props }: ComponentProps<"label">) => (
    <label htmlFor={htmlFor} {...props}>
      {children}
    </label>
  ),
  Switch: ({
    checked,
    onCheckedChange,
    disabled,
    "aria-labelledby": labelledBy,
  }: {
    checked?: boolean;
    onCheckedChange?: (next: boolean) => void;
    disabled?: boolean;
    "aria-labelledby"?: string;
  }) => (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onCheckedChange?.(!checked)}
    />
  ),
  Dialog: ({ open, children }: { open: boolean; children?: ReactNode }) =>
    open ? <div role="dialog">{children}</div> : null,
  DialogContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children?: ReactNode }) => <h2>{children}</h2>,
  DialogDescription: ({ children }: { children?: ReactNode }) => <p>{children}</p>,
}));

const listPairedPhones = vi.hoisted(() => vi.fn());
const createPhonePairingCode = vi.hoisted(() => vi.fn());
const revokePairedPhone = vi.hoisted(() => vi.fn());
const revokeAllPairedPhones = vi.hoisted(() => vi.fn());

vi.mock("../../lib/auth/phone-pairing", () => ({
  listPairedPhones,
  createPhonePairingCode,
  revokePairedPhone,
  revokeAllPairedPhones,
}));

function setDesktop(phoneAccess: LaresDesktop["phoneAccess"]) {
  (window as { laresDesktop?: Partial<LaresDesktop> }).laresDesktop = phoneAccess
    ? { phoneAccess }
    : undefined;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("PhonePairingSettings", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let queryClient: QueryClient;

  beforeEach(() => {
    i18n.load("en", {});
    i18n.activate("en");
    container = document.createElement("div");
    document.body.appendChild(container);
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    root = createRoot(container, queryClient);
    toastSuccess.mockReset();
    toastError.mockReset();
    listPairedPhones.mockReset().mockResolvedValue([]);
    createPhonePairingCode.mockReset();
    revokePairedPhone.mockReset().mockResolvedValue(undefined);
    revokeAllPairedPhones.mockReset().mockResolvedValue(undefined);
  });

  function switchNamed(name: string) {
    return [...container.querySelectorAll<HTMLButtonElement>("[role='switch']")].find(
      (control) =>
        document.getElementById(control.getAttribute("aria-labelledby")!)?.textContent === name,
    )!;
  }

  function buttonNamed(name: string) {
    return [...container.querySelectorAll("button")].find((button) => button.textContent === name);
  }

  async function click(control: HTMLButtonElement) {
    await act(async () => {
      control.click();
    });
    await act(async () => {
      await flush();
    });
  }

  async function show() {
    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <PhonePairingSettings />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await flush();
    });
  }

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    setDesktop(undefined);
  });

  it("stays hidden when not connected to This computer", async () => {
    setDesktop({ state: async () => null, update: async () => null });
    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <PhonePairingSettings />
        </I18nProvider>,
      );
      await flush();
    });
    expect(container.querySelector("[data-testid='phone-pairing-settings']")).toBeNull();
  });

  it("enables LAN access, opens a pairing QR dialog, and revokes paired phones", async () => {
    let current: DesktopPhoneAccessState = {
      mode: "off",
      reachableOrigin: null,
      lanOrigin: "http://192.168.1.25:45173",
      httpsOrigin: null,
      localPort: 45173,
    };
    const update = vi.fn(async (config) => {
      current =
        config.mode === "lan"
          ? { ...current, mode: "lan", reachableOrigin: current.lanOrigin }
          : config.mode === "https"
            ? {
                ...current,
                mode: "https",
                httpsOrigin: config.origin,
                reachableOrigin: config.origin,
              }
            : { ...current, mode: "off", reachableOrigin: null };
      return current;
    });
    setDesktop({ state: async () => current, update });
    listPairedPhones.mockResolvedValue([
      {
        sessionId: "sess-1",
        deviceName: "iPhone 16",
        createdAt: "2026-12-08T10:00:00.000Z",
        updatedAt: "2026-12-08T10:00:00.000Z",
        ipAddress: "192.168.1.88",
      },
    ]);
    createPhonePairingCode.mockResolvedValue({
      code: "a".repeat(43),
      expiresAt: "2026-12-08T10:05:00.000Z",
    });

    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <PhonePairingSettings />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await flush();
    });

    // A desktop without the relay: on means the same network.
    await click(switchNamed("Allow phones to connect"));
    expect(update).toHaveBeenCalledWith({ mode: "lan" });

    // Open Pair phone dialog and verify QR code renders.
    const pairButton = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Pair phone"),
    );
    expect(pairButton).toBeTruthy();
    await act(async () => {
      pairButton!.click();
    });
    await act(async () => {
      await flush();
    });
    expect(container.querySelector("[role='dialog']")).not.toBeNull();
    expect(container.querySelector("svg[aria-label='Phone pairing QR code']")).not.toBeNull();

    // Revoke paired phone.
    const revokeBtn = container.querySelector(
      "button[aria-label='Disconnect iPhone 16']",
    ) as HTMLButtonElement;
    await act(async () => {
      revokeBtn.click();
    });
    await act(async () => {
      await flush();
    });
    expect(revokePairedPhone).toHaveBeenCalledWith("sess-1");

    // Turning access off revokes all paired phones and resets to loopback-only.
    await click(switchNamed("Allow phones to connect"));
    expect(revokeAllPairedPhones).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenLastCalledWith({ mode: "off" });
  });

  it("pairs through the relay and cuts a disconnected phone off at once", async () => {
    const relayPairingLink = vi.fn(async (code: string) => `lares://pair?code=${code}`);
    const revoke = vi.fn(async () => undefined);
    const state: DesktopPhoneAccessState = {
      mode: "relay",
      reachableOrigin: null,
      lanOrigin: null,
      httpsOrigin: null,
      localPort: 45173,
    };
    setDesktop({ state: async () => state, update: async () => state, relayPairingLink, revoke });
    listPairedPhones.mockResolvedValue([
      {
        sessionId: "sess-1",
        deviceName: "iPhone",
        createdAt: "2026-12-08T10:00:00.000Z",
        updatedAt: "2026-12-08T10:00:00.000Z",
        ipAddress: "192.0.2.1",
      },
    ]);
    createPhonePairingCode.mockResolvedValue({ code: "a".repeat(43), expiresAt: "" });
    await act(async () => {
      root.render(
        <I18nProvider i18n={i18n}>
          <PhonePairingSettings />
        </I18nProvider>,
      );
    });
    await act(async () => {
      await flush();
    });
    expect(container.textContent).not.toContain("192.0.2.1");
    const pair = [...container.querySelectorAll("button")].find((button) =>
      button.textContent?.includes("Pair phone"),
    );
    await act(async () => {
      pair!.click();
    });
    await act(async () => {
      await flush();
    });
    expect(relayPairingLink).toHaveBeenCalledWith("a".repeat(43));
    await act(async () => {
      container.querySelector<HTMLButtonElement>("button[aria-label='Disconnect iPhone']")!.click();
    });
    await act(async () => {
      await flush();
    });
    expect(revoke).toHaveBeenCalledWith("sess-1");
    expect(revokePairedPhone).toHaveBeenCalledWith("sess-1");
  });

  it.each(["lan", "https"] as const)("leaves a saved %s choice as it is", async (mode) => {
    const origin = mode === "lan" ? "http://192.168.1.25:45173" : "https://mac.example.test";
    const update = vi.fn(async () => null);
    setDesktop({
      state: async () => ({
        mode,
        reachableOrigin: origin,
        lanOrigin: "http://192.168.1.25:45173",
        httpsOrigin: mode === "https" ? origin : null,
        localPort: 45173,
      }),
      update,
      relayPairingLink: async () => null,
    });
    await show();
    expect(switchNamed("Allow phones to connect").getAttribute("aria-checked")).toBe("true");
    expect(switchNamed("Same network only").getAttribute("aria-checked")).toBe(
      String(mode === "lan"),
    );
    expect(Boolean(buttonNamed("Remove"))).toBe(mode === "https");
    expect(buttonNamed("Advanced")!.getAttribute("aria-expanded")).toBe("true");
    expect(container.textContent).toContain("means pairing them again");
    expect(update).not.toHaveBeenCalled();
    expect(revokeAllPairedPhones).not.toHaveBeenCalled();
  });

  it("offers Same network only when the relay does not answer, and disconnects nobody", async () => {
    const state: DesktopPhoneAccessState = {
      mode: "off",
      reachableOrigin: null,
      lanOrigin: null,
      httpsOrigin: null,
      localPort: 45173,
    };
    const update = vi.fn(async (config) =>
      config.mode === "relay" ? { ...state, problem: "relay-unreachable" as const } : state,
    );
    setDesktop({ state: async () => state, update, relayPairingLink: async () => null });
    await show();
    await click(switchNamed("Allow phones to connect"));
    expect(update).toHaveBeenCalledWith({ mode: "relay" });
    expect(container.textContent).toContain("Away from home is not available right now.");
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(revokeAllPairedPhones).not.toHaveBeenCalled();

    await click(buttonNamed("Same network only")!);
    expect(update).toHaveBeenLastCalledWith({ mode: "lan" });
  });
});
