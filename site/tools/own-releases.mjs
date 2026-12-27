/**
 * Lares's own releases, newest first. Below them the changelog keeps the history of the project
 * Lares was built from, which starts where the version numbers go back up.
 */
export function ownReleases(releases) {
  const older = releases.findIndex(
    ({ version }, i) =>
      i > 0 && version.localeCompare(releases[i - 1].version, "en", { numeric: true }) > 0,
  );
  return older === -1 ? releases : releases.slice(0, older);
}

/** Whether a version is still waiting to be released: it is newer than the latest one people can download. */
export function isUnreleased(version, latest) {
  return latest !== null && version.localeCompare(latest, "en", { numeric: true }) > 0;
}

/**
 * The latest version on GitHub Releases, read from where its "latest" address leads, which unlike the
 * API has no hourly limit. Null when it can't be read: the page then lists every version, and its
 * script hides what is not out yet.
 */
export async function latestRelease(repo) {
  try {
    const res = await fetch(`${repo}/releases/latest`, {
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    return res.headers.get("location")?.match(/\/releases\/tag\/v([^/]+)$/)?.[1] ?? null;
  } catch {
    return null;
  }
}
