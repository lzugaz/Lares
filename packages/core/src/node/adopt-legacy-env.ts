import { adoptLegacyEnv } from "./legacy-env.js";

// Imported first by a process entry point, so every setting is read under its current name.
adoptLegacyEnv();
