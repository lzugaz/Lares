/**
 * What a client needs to draw a bot's still avatar and colour its chat, without loading the
 * rest of core. Motion and activity stay in the main entry.
 */
export { BOT_COLOR_LIST, parseBotAvatarValue } from "@rakazo/contracts";
export {
  botLookState,
  botLookStyle,
  botLookWithColor,
  botLookWithStyle,
  newBotLook,
} from "../bots/bot-look.js";
export { avatarEyeRects, avatarIdentitySeed } from "./avatar-shape.js";
export {
  botEyeTone,
  chatUserBubbleColors,
  INVITE_AVATAR_COLORS,
  resolvePersonaColorDef,
} from "./bot-avatar-colors.js";
export type { GroupAvatarSlot } from "./group-avatar-layout.js";
export { groupAvatarLayout } from "./group-avatar-layout.js";
export {
  LARES_AVATAR_STYLE_NAMES,
  LARES_AVATAR_VIEWBOX,
  laresAvatarArt,
  laresAvatarSilhouette,
  laresStyleForIdentity,
} from "./lares-avatar-art.js";
export {
  LOGO_AVATAR_BODY_Y,
  LOGO_AVATAR_EYES,
  LOGO_AVATAR_VIEWBOX,
  LOGO_BODY_PATH,
  logoAvatarEyeInk,
} from "./logo-avatar-art.js";
export { seededLogoAvatarColor } from "./logo-avatar-traits.js";
