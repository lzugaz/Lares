// @vitest-environment jsdom
import type { LaresDesktopMcpOAuthCallback, LaresDesktopOAuthCallback } from "@lares/contracts";
import { beforeEach, expect, it, vi } from "vitest";
import {
  cancelBrowserSignIn,
  connectMcpEndpoint,
  connectMcpOauth,
  MCP_OAUTH_CHANNEL,
} from "./mcp-connect";

const rpcMock = vi.hoisted(() => ({
  mcp: { servers: { connect: vi.fn() }, oauth: { begin: vi.fn(), complete: vi.fn() } },
}));
vi.mock("../query/rpc", () => ({
  rpc: rpcMock,
  rpcForSpace: () => rpcMock,
  selectedSpaceId: () => null,
}));

const authorizationUrl = "https://provider.example.com/authorize?state=session-1";

function openPopup() {
  const value = { closed: false, close: vi.fn(() => (value.closed = true)) };
  vi.spyOn(window, "open").mockReturnValue(value as unknown as Window);
  return value;
}

beforeEach(() => {
  vi.restoreAllMocks();
  rpcMock.mcp.oauth.begin.mockReset().mockResolvedValue({
    status: "authorization_required",
    sessionId: "session-1",
    authorizationUrl,
  });
  rpcMock.mcp.oauth.complete.mockReset().mockResolvedValue({ ok: true });
  rpcMock.mcp.servers.connect.mockReset().mockResolvedValue({
    server: { id: "clx456" },
    signIn: { status: "authorization_required", sessionId: "session-1", authorizationUrl },
  });
});

it("gives the desktop shell a per-server sign-in window and completes its captured code once", async () => {
  let captured: ((callback: LaresDesktopMcpOAuthCallback) => void) | undefined;
  const unsubscribe = vi.fn();
  window.laresDesktop = {
    platform: "darwin",
    mcpBrowser: {
      clear: vi.fn(),
      onOAuthCallback: (listener: (callback: LaresDesktopMcpOAuthCallback) => void) => {
        captured = listener;
        return unsubscribe;
      },
    },
  } as unknown as NonNullable<Window["laresDesktop"]>;
  openPopup();

  try {
    const connecting = connectMcpOauth("clx123");
    await vi.waitFor(() => expect(captured).toBeTypeOf("function"));
    expect(window.open).toHaveBeenCalledWith(
      authorizationUrl,
      "lares-mcp-signin:clx123",
      "popup,width=560,height=720",
    );

    // Another server's code, and a stale attempt's state, are not this sign-in.
    captured?.({ serverId: "other", code: "code-0", state: "session-1" });
    captured?.({ serverId: "clx123", code: "code-0", state: "session-0" });
    expect(rpcMock.mcp.oauth.complete).not.toHaveBeenCalled();

    // The shell can report one callback twice; the session completes only once.
    captured?.({ serverId: "clx123", code: "code-1", state: "session-1" });
    captured?.({ serverId: "clx123", code: "code-1", state: "session-1" });
    await expect(connecting).resolves.toBe("connected");
    expect(rpcMock.mcp.oauth.complete).toHaveBeenCalledOnce();
    expect(rpcMock.mcp.oauth.complete).toHaveBeenCalledWith({
      sessionId: "session-1",
      code: "code-1",
      state: "session-1",
    });
    expect(unsubscribe).toHaveBeenCalled();
  } finally {
    delete window.laresDesktop;
  }
});

it("keeps the browser flow's session-named window and callback page", async () => {
  openPopup();

  const connecting = connectMcpOauth("clx123");
  await vi.waitFor(() =>
    expect(window.open).toHaveBeenCalledWith(
      authorizationUrl,
      `${MCP_OAUTH_CHANNEL}:session-1`,
      "popup,width=560,height=720",
    ),
  );
  const callbackPage = new BroadcastChannel(MCP_OAUTH_CHANNEL);
  callbackPage.postMessage({ type: "mcp-oauth-complete", sessionId: "session-1" });
  callbackPage.close();

  await expect(connecting).resolves.toBe("connected");
  expect(rpcMock.mcp.oauth.complete).not.toHaveBeenCalled();
});

it("treats a refusal of this attempt as a cancel and ignores a stale one", async () => {
  let captured: ((callback: LaresDesktopMcpOAuthCallback) => void) | undefined;
  window.laresDesktop = {
    platform: "linux",
    mcpBrowser: {
      clear: vi.fn(),
      onOAuthCallback: (listener: (callback: LaresDesktopMcpOAuthCallback) => void) => {
        captured = listener;
        return () => undefined;
      },
    },
  } as unknown as NonNullable<Window["laresDesktop"]>;
  openPopup();

  try {
    const connecting = connectMcpOauth("clx123");
    await vi.waitFor(() => expect(captured).toBeTypeOf("function"));
    captured?.({ serverId: "clx123", code: null, state: "session-0" });
    captured?.({ serverId: "clx123", code: null, state: "session-1" });

    await expect(connecting).resolves.toBe("cancelled");
    expect(rpcMock.mcp.oauth.complete).not.toHaveBeenCalled();
  } finally {
    delete window.laresDesktop;
  }
});

it("opens a catalog server's desktop sign-in window once the server exists", async () => {
  let captured: ((callback: LaresDesktopMcpOAuthCallback) => void) | undefined;
  window.laresDesktop = {
    platform: "darwin",
    mcpBrowser: {
      clear: vi.fn(),
      onOAuthCallback: (listener: (callback: LaresDesktopMcpOAuthCallback) => void) => {
        captured = listener;
        return () => undefined;
      },
    },
  } as unknown as NonNullable<Window["laresDesktop"]>;
  openPopup();

  try {
    const connecting = connectMcpEndpoint({
      name: "Tracker",
      endpoint: "https://mcp.tracker.example/mcp",
      botId: "bot-1",
    });
    await vi.waitFor(() => expect(captured).toBeTypeOf("function"));
    expect(rpcMock.mcp.servers.connect).toHaveBeenCalledWith({
      name: "Tracker",
      endpoint: "https://mcp.tracker.example/mcp",
      botId: "bot-1",
      redirectUri: `${window.location.origin}/mcp/oauth/callback`,
    });
    expect(window.open).toHaveBeenCalledWith(
      authorizationUrl,
      "lares-mcp-signin:clx456",
      "popup,width=560,height=720",
    );

    captured?.({ serverId: "clx456", code: "code-1", state: "session-1" });
    await expect(connecting).resolves.toBe("connected");
  } finally {
    delete window.laresDesktop;
  }
});

it("returns a catalog server that needs no sign-in without opening a window", async () => {
  rpcMock.mcp.servers.connect.mockResolvedValue({
    server: { id: "clx456" },
    signIn: { status: "authorization_not_requested" },
  });
  const open = vi.spyOn(window, "open");

  await expect(
    connectMcpEndpoint({ name: "Docs", endpoint: "https://docs.example/mcp" }),
  ).resolves.toBe("authorization_not_requested");
  expect(open).not.toHaveBeenCalled();
});

it("lets the desktop shell finish a sign-in the provider sent to a loopback address", async () => {
  let loopback: ((callback: LaresDesktopOAuthCallback) => void) | undefined;
  const releaseLoopback = vi.fn();
  const releaseCallback = vi.fn();
  window.laresDesktop = {
    platform: "win32",
    mcpBrowser: { clear: vi.fn(), onOAuthCallback: () => releaseCallback },
    oauth: {
      onCallback: (listener: (callback: LaresDesktopOAuthCallback) => void) => {
        loopback = listener;
        return releaseLoopback;
      },
    },
  } as unknown as NonNullable<Window["laresDesktop"]>;
  openPopup();

  try {
    const connecting = connectMcpOauth("clx123");
    await vi.waitFor(() => expect(loopback).toBeTypeOf("function"));
    expect(rpcMock.mcp.oauth.begin).toHaveBeenCalledWith({
      serverId: "clx123",
      redirectUri: `${window.location.origin}/mcp/oauth/callback`,
      capturesLoopback: true,
    });

    // Another sign-in's loopback code, or one without a state, is not this session's.
    loopback?.({ code: "code-0", state: "session-0" });
    loopback?.({ code: "code-0" });
    expect(rpcMock.mcp.oauth.complete).not.toHaveBeenCalled();

    loopback?.({ code: "code-1", state: "session-1" });
    loopback?.({ code: "code-1", state: "session-1" });
    await expect(connecting).resolves.toBe("connected");
    expect(rpcMock.mcp.oauth.complete).toHaveBeenCalledOnce();
    expect(rpcMock.mcp.oauth.complete).toHaveBeenCalledWith({
      sessionId: "session-1",
      code: "code-1",
      state: "session-1",
    });
    expect(releaseLoopback).toHaveBeenCalled();
    expect(releaseCallback).toHaveBeenCalled();
  } finally {
    delete window.laresDesktop;
  }
});

it("does not offer a loopback redirect from a browser or an older desktop app", async () => {
  openPopup();
  void connectMcpOauth("clx123").catch(() => undefined);
  await vi.waitFor(() => expect(rpcMock.mcp.oauth.begin).toHaveBeenCalledOnce());
  expect(rpcMock.mcp.oauth.begin.mock.calls[0]?.[0].capturesLoopback).toBeUndefined();

  window.laresDesktop = {
    platform: "darwin",
    mcpBrowser: { clear: vi.fn(), onOAuthCallback: () => () => undefined },
  } as unknown as NonNullable<Window["laresDesktop"]>;
  try {
    void connectMcpOauth("clx123").catch(() => undefined);
    await vi.waitFor(() => expect(rpcMock.mcp.oauth.begin).toHaveBeenCalledTimes(2));
    expect(rpcMock.mcp.oauth.begin.mock.calls[1]?.[0].capturesLoopback).toBeUndefined();
  } finally {
    delete window.laresDesktop;
  }
});

it("signs in through the person's own browser where the provider refuses app windows", async () => {
  const url = "https://accounts.google.com/o/oauth2/v2/auth?state=session-1";
  rpcMock.mcp.oauth.begin.mockResolvedValue({
    status: "authorization_required",
    sessionId: "session-1",
    authorizationUrl: url,
  });
  let captured: ((callback: LaresDesktopOAuthCallback) => void) | undefined;
  const oauth = {
    open: vi.fn(async () => undefined),
    cancel: vi.fn(async () => undefined),
    onCallback: (listener: (callback: LaresDesktopOAuthCallback) => void) => {
      captured = listener;
      return () => undefined;
    },
  };
  window.laresDesktop = { platform: "darwin", mcpBrowser: {}, oauth } as unknown as NonNullable<
    Window["laresDesktop"]
  >;
  const popup = vi.spyOn(window, "open");
  try {
    const cancelled = connectMcpOauth("clx123");
    await vi.waitFor(() => expect(oauth.open).toHaveBeenCalledWith(url));
    cancelBrowserSignIn();
    await expect(cancelled).resolves.toBe("cancelled");
    // The address it came back to is free again for the next sign-in.
    expect(oauth.cancel).toHaveBeenCalledWith(url);

    const connecting = connectMcpOauth("clx123");
    await vi.waitFor(() => expect(oauth.open).toHaveBeenCalledTimes(2));
    captured?.({ code: "stale", state: "session-0" });
    captured?.({ code: "code-1", state: "session-1" });
    await expect(connecting).resolves.toBe("connected");
    expect(rpcMock.mcp.oauth.complete).toHaveBeenCalledExactlyOnceWith({
      sessionId: "session-1",
      code: "code-1",
      state: "session-1",
    });
    expect(popup).not.toHaveBeenCalled();
  } finally {
    delete window.laresDesktop;
  }
});
