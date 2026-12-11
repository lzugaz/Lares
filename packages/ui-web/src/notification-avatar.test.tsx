import { notificationAvatarSource } from "@rakazo/core";
import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { BotAvatar } from "./bot-avatar.js";

type Attributes = Record<string, string>;

function tags(svg: string, name: string): Attributes[] {
  return Array.from(svg.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "g")), (tag) =>
    Object.fromEntries(
      Array.from(tag[1]!.matchAll(/([\w-]+)="([^"]*)"/g), (attribute) => [
        attribute[1]!,
        attribute[2]!,
      ]),
    ),
  );
}

it.each<[string, { color: string; avatarSet?: "rakazo" }]>([
  ["plain color", { color: "#14b8a6" }],
  ["earlier studio shape", { color: "#8B5CF6::shape_3" }],
  ["Lares character", { color: "#A8233D::lares_centurion" }],
  ["removed logo set", { color: "#14b8a6", avatarSet: "rakazo" }],
])("draws the %s notification portrait from the chat avatar's geometry", (_, avatar) => {
  const bot = { id: "agent-1", ...avatar };
  const source = notificationAvatarSource(bot);
  const portrait = decodeURIComponent(source.slice(source.indexOf(",") + 1));
  const chat = renderToString(
    <BotAvatar color={bot.color} identity={bot.id} avatarSet={bot.avatarSet} />,
  );

  const [svg] = tags(portrait, "svg");
  expect(tags(chat, "svg")).toContainEqual(expect.objectContaining({ viewBox: svg!.viewBox }));
  const chatPaths = tags(chat, "path");
  for (const path of tags(portrait, "path")) {
    expect(chatPaths).toContainEqual(expect.objectContaining({ d: path.d, fill: path.fill }));
  }
  const eyes = tags(portrait, "rect");
  expect(eyes).toHaveLength(2);
  for (const eye of eyes) expect(tags(chat, "rect")).toContainEqual(expect.objectContaining(eye));
});
