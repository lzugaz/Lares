/** Shared by connection settings and reporting before the full API module can load. */
export const API_BASE_STORAGE_KEY = "lares.api_base";
export const LOCAL_API = "http://127.0.0.1:3100";
/** False in the released app, where people connect their own computer. A dev build has this one. */
export const HAS_DEFAULT_SERVER =
  Boolean(process.env.EXPO_PUBLIC_API_URL) || (typeof __DEV__ !== "undefined" && __DEV__);
export const DEFAULT_API = process.env.EXPO_PUBLIC_API_URL ?? LOCAL_API;
