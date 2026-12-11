import { WAITING_ON_USER_RUN_STATUSES, WORKING_RUN_STATUSES } from "@rakazo/core";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  BOT_COLORS,
  BotAvatar,
  BotStylePreview,
  DEFAULT_BOT_AVATAR_COLOR,
  defaultBotAvatarValue,
  resolvePersonaColorDef,
} from "./bot-avatar.js";

describe("BotAvatar", () => {
  it("moves a working character without a ring", () => {
    const html = renderToString(
      <BotAvatar color="#8B5CF6::lares_column" identity="maya" status="running" />,
    );
    expect(html).toContain('data-lares-style="column"');
    expect(html).toContain('data-working="true"');
    expect(html).toContain("rakazo-mascot-avatar-body-working");
    expect(html).not.toContain("rakazo-bot-avatar-ring");
  });

  // Button sizes any SVG without a size class, which beats width/height attributes but not inline styles.
  it("sizes the character with an inline style so icon sizing in a button cannot shrink it", () => {
    const html = renderToString(<BotAvatar color="#8B5CF6::lares_blob" size={26} />);
    const svg = html.match(/<svg[^>]*rakazo-lares-avatar[^>]*>/)?.[0];
    expect(svg).toMatch(/style="[^"]*width:26px;height:26px/);
  });

  it.each([...WORKING_RUN_STATUSES])("marks run status %s as working", (status) => {
    const html = renderToString(<BotAvatar color="#3B82F6" status={status} />);
    expect(html).toContain("<svg");
    expect(html).toContain('data-working="true"');
  });

  it("keeps working attribute false when idle", () => {
    const html = renderToString(<BotAvatar color="#F59E0B" status="idle" />);
    expect(html).toContain('data-working="false"');
  });

  it("draws a plain-color bot as the character its id picks", () => {
    const first = renderToString(<BotAvatar color={DEFAULT_BOT_AVATAR_COLOR} identity="maya" />);
    expect(first).toBe(
      renderToString(<BotAvatar color={DEFAULT_BOT_AVATAR_COLOR} identity="maya" />),
    );
    expect(first).toContain("data-lares-style=");
  });

  it("maps an earlier studio shape and the removed logo set onto Lares characters", () => {
    const shaped = renderToString(<BotAvatar color="#8B5CF6::shape_3" identity="maya" />);
    expect(shaped).toContain('data-lares-style="column"');
    const logo = renderToString(<BotAvatar color="#8B5CF6" avatarSet="rakazo" identity="maya" />);
    expect(logo).toContain('data-lares-style="centurion"');
  });

  it("resolves explicit colors and shapes", () => {
    expect(resolvePersonaColorDef("bot", "#10B981").hex).toBe("#00C972");
    expect(resolvePersonaColorDef("bot", "#fff").hex).toBe("#fff");
    expect(BOT_COLORS.length).toBeGreaterThan(0);
  });

  it("falls back to the identity palette for invalid custom hex", () => {
    expect(resolvePersonaColorDef("bot", "#zzzzzz")).toEqual(resolvePersonaColorDef("bot"));
    expect(resolvePersonaColorDef("bot", "#ggg")).toEqual(resolvePersonaColorDef("bot"));
  });

  it("renders uploaded images without the geometric svg", () => {
    const html = renderToString(
      <BotAvatar color="data:image/png;base64,abc" identity="maya" size={32} />,
    );
    expect(html).toContain("<img");
    expect(html).not.toContain("<path");
    expect(html).not.toContain("rakazo-mascot-avatar");
  });

  it("keeps a working photo ring outside the clipped image and uses the status token", () => {
    const html = renderToString(
      <BotAvatar color="data:image/png;base64,abc" identity="maya" size={32} status="running" />,
    );
    expect(html).toContain('class="rakazo-bot-avatar relative shrink-0 select-none"');
    expect(html).toContain("rakazo-bot-avatar-picture");
    expect(html).toContain("rakazo-bot-avatar-ring-working");
    expect(html).toContain("stroke-status-working");
    expect(html).toContain('data-working="true"');
    expect(html.indexOf("rakazo-bot-avatar-picture")).toBeLessThan(
      html.indexOf("rakazo-bot-avatar-ring"),
    );
  });

  it("keeps the ring off while a bot waits on the user", () => {
    for (const status of WAITING_ON_USER_RUN_STATUSES) {
      const html = renderToString(
        <BotAvatar color="data:image/png;base64,abc" identity="maya" size={32} status={status} />,
      );
      expect(html).toContain('data-working="false"');
      expect(html).not.toContain("rakazo-bot-avatar-ring");
    }
  });

  it("keeps idle photo avatars ring-free", () => {
    const html = renderToString(
      <BotAvatar color="data:image/png;base64,abc" identity="maya" size={32} status="idle" />,
    );
    expect(html).toContain("rakazo-bot-avatar-picture");
    expect(html).toContain('data-working="false"');
    expect(html).not.toContain("rakazo-bot-avatar-ring");
  });

  it("does not treat arbitrary http(s) color values as remote images", () => {
    const html = renderToString(
      <BotAvatar color="https://evil.example/track.png" identity="maya" size={32} />,
    );
    expect(html).not.toContain("<img");
    expect(html).not.toContain("evil.example");
  });

  it("restores a plain color when the look is reset", () => {
    expect(defaultBotAvatarValue(`${DEFAULT_BOT_AVATAR_COLOR}::lares_aureus`)).toBe(
      DEFAULT_BOT_AVATAR_COLOR,
    );
    expect(defaultBotAvatarValue("#EAB308::shape_1")).toBe("#EAB308");
    expect(defaultBotAvatarValue("data:image/png;base64,abc")).toBe(DEFAULT_BOT_AVATAR_COLOR);
    expect(defaultBotAvatarValue("")).toBe(DEFAULT_BOT_AVATAR_COLOR);
  });

  it("exposes the style picker name and pressed state", () => {
    const html = renderToString(
      <BotStylePreview
        style="temple"
        label="Shape 8"
        color="#8B5CF6"
        selected
        onClick={() => undefined}
      />,
    );
    expect(html).toContain('aria-label="Shape 8"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain("focus-visible:ring-2");
  });

  it("draws the glossy eyes of a character", () => {
    const html = renderToString(<BotAvatar color="#A8233D::lares_centurion" />);
    expect(html).toContain('fill="#FFFFFF"');
  });
});
