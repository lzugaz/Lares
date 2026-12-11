import {
  BotAvatarSetSchema,
  isBotAvatarValue,
  LARES_AVATAR_STYLES,
  parseBotAvatarValue,
  resolveBotAvatarSet,
} from "@rakazo/contracts";
import {
  avatarEyeRects,
  BOT_COLOR_LIST,
  botLookStyle,
  botLookWithStyle,
  LARES_AVATAR_STYLE_NAMES,
  laresAvatarArt,
  laresAvatarSilhouette,
  resolvePersonaColorDef,
} from "@rakazo/core/avatar-art";
import { avatarSetRequest } from "@rakazo/i18n/avatar-set-request";
import type { Result, Sources } from "../../app.contract.d.ts";
import { KEPT, reply, rpc, serverBase } from "../api/client.ts";
import { keepNewBotDraft } from "../thread/drafts.ts";
import { avatarRequest } from "./avatar-request.prompt.ts";

type BotAvatar = Result<"newBotLook">["avatar"];

/**
 * The same still avatar in a bot's profile, chats and groups. Exact draws one body path with two
 * eyes, so a character shows as its silhouette in its main color; accessories are not drawn here.
 */
export function botAvatar(id: string, value: string, avatarSet?: string): BotAvatar {
  const parsed = parseBotAvatarValue(value);
  const color = resolvePersonaColorDef(
    id,
    parsed.kind === "color" || parsed.kind === "lares" ? parsed.color : undefined,
  ).hex;
  const style = botLookStyle(value, id, avatarSet);
  const art = laresAvatarArt(style, color);
  return {
    path: laresAvatarSilhouette(style),
    frame: art.viewBox,
    eyes: art.eyes.map(({ x, y, width, height, rx }) => ({ x, y, width, height, rx })),
    color: art.under.find((layer) => layer.fill !== "none")?.fill ?? color,
    eye: "light",
    photo:
      parsed.kind === "image" &&
      !parsed.imageUrl.startsWith("/") &&
      isBotAvatarValue(parsed.imageUrl)
        ? parsed.imageUrl
        : "",
    photoUrl: parsed.kind === "image" && parsed.imageUrl.startsWith("/") ? parsed.imageUrl : "",
    tilt: art.eyeTilt,
    offset: 0,
  };
}

export const NO_AVATAR: BotAvatar = {
  frame: "",
  eyes: [],
  path: "",
  color: "",
  eye: "page",
  photo: "",
  photoUrl: "",
  tilt: 0,
  offset: 0,
};

function avatarValue(color: string, shape: number): string {
  const style = LARES_AVATAR_STYLES[shape];
  return style ? botLookWithStyle(color, style) : color;
}

export const avatarSources: Pick<
  Sources,
  | "botAppearanceChoices"
  | "botAppearancePreview"
  | "botAvatarRequest"
  | "createAvatarDesigner"
  | "saveBotAppearance"
> = {
  botAppearanceChoices: ([id, value, avatarSet]) => {
    const selected = botAvatar(id, value, avatarSet);
    const parsed = parseBotAvatarValue(value);
    const colors = BOT_COLOR_LIST.map(({ id, name, hex }) => ({ id, title: name, value: hex }));
    if (!colors.some(({ value }) => value === selected.color)) {
      colors.unshift({ id: "custom", title: "Current color", value: selected.color });
    }
    return {
      color: selected.color,
      avatarSet: resolveBotAvatarSet(avatarSet),
      shape: parsed.kind === "lares" ? LARES_AVATAR_STYLES.indexOf(parsed.style) : -1,
      hasPhoto: parsed.kind === "image",
      colors,
    };
  },
  botAppearancePreview: ([id, color, shape, avatarSet]) => ({
    avatar: botAvatar(id, avatarValue(color, shape), avatarSet),
    shapes: [
      { index: -1, title: "Automatic shape", avatar: botAvatar(id, color, avatarSet) },
      ...LARES_AVATAR_STYLES.map((key, index) => ({
        index,
        title: LARES_AVATAR_STYLE_NAMES[key],
        avatar: botAvatar(id, avatarValue(color, index)),
      })),
    ],
  }),
  botAvatarRequest: async ([spaceId], store) => {
    const { available } = await rpc(store, "botAvatars/generation", undefined, {
      space: spaceId || undefined,
    });
    return available ? avatarRequest : "";
  },
  createAvatarDesigner: async ([space, retryId], store, storage) => {
    let id = "";
    const { error } = await reply(async () => {
      const base = serverBase(store);
      const token = store.get(KEPT.token);
      if (!space || !token) return;
      const createdId =
        retryId ||
        (await rpc(store, "botAvatars/createDesigner", undefined, { base, token, space })).id;
      const isCurrent = () => store.get(KEPT.token) === token && serverBase(store) === base;
      if (!isCurrent()) return;
      id = createdId;
      await keepNewBotDraft(storage, id, avatarSetRequest.message, isCurrent);
    });
    return { id, error };
  },
  saveBotAppearance: (
    [id, spaceId, expectedColor, expectedSet, color, shape, changedSet, followDefault, photo],
    store,
  ) =>
    reply(async () => {
      await rpc(
        store,
        "bots/update",
        {
          botId: id,
          expectedColor,
          expectedAvatarSet: BotAvatarSetSchema.safeParse(expectedSet).data,
          avatarSet: BotAvatarSetSchema.safeParse(changedSet).data,
          followDefaultAvatarSet: followDefault || undefined,
          color: photo || avatarValue(color, shape),
        },
        { space: spaceId || undefined },
      );
    }),
};
