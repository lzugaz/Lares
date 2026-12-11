// compat-shim(after v0.23.0): installs that started before the rename set `RAKAZO_*` variables.
const LEGACY_PREFIX = "RAKAZO_";
const PREFIX = "LARES_";

/**
 * Copies every `RAKAZO_X` setting that has no `LARES_X` beside it to `LARES_X`, so code reads the
 * new names only. Entry points call it once, before anything reads the environment.
 */
export function adoptLegacyEnv(env: NodeJS.ProcessEnv = process.env): void {
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(LEGACY_PREFIX) || value === undefined) continue;
    const current = `${PREFIX}${key.slice(LEGACY_PREFIX.length)}`;
    if (env[current] === undefined) env[current] = value;
  }
}

const LEGACY_ASSIGNMENT = /^(\s*(?:export\s+)?)RAKAZO_([A-Za-z0-9_]+)(\s*=)/;

/**
 * An environment file with its `RAKAZO_X=` assignments renamed to `LARES_X=`. A legacy line is
 * dropped when the file already sets `LARES_X`, which wins.
 */
export function renameLegacyEnvKeys(contents: string): string {
  const lines = contents.split("\n");
  const current = new Set(
    lines.flatMap((line) => /^\s*(?:export\s+)?(LARES_[A-Za-z0-9_]+)\s*=/.exec(line)?.[1] ?? []),
  );
  return lines
    .flatMap((line) => {
      const match = LEGACY_ASSIGNMENT.exec(line);
      if (!match) return [line];
      if (current.has(`${PREFIX}${match[2]}`)) return [];
      return [line.replace(LEGACY_ASSIGNMENT, `$1${PREFIX}$2$3`)];
    })
    .join("\n");
}
