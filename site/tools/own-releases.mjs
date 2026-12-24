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
