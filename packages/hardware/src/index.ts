export { MIN_AGENT_QUALITY, MODEL_CATALOG } from "./catalog.js";
export { detectHardware } from "./detect.js";
export {
  INSTALLED_MIN_QUALITY_SHARE,
  isChatModel,
  planInstalled,
} from "./installed.js";
export {
  contextVariantName,
  DEFAULT_OLLAMA_URL,
  localModelEnv,
  mergeEnvText,
} from "./local-env.js";
export { OllamaClient } from "./ollama.js";
export { recommendModels } from "./recommend.js";
export { isTooSlow, MIN_CHAT_TOKENS_PER_SECOND, stepDownFits } from "./speed-check.js";
export {
  catalogModelFor,
  MIN_UPGRADE_QUALITY_GAIN,
  suggestionKey,
  suggestModel,
} from "./suggest.js";
export type * from "./types.js";
