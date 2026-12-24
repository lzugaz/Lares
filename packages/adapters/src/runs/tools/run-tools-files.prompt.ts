/** attach_file could not read a path inside the bot's home. */
export function attachFileNotFoundError(filePath: string, teamFolder?: string): string {
  const home = teamFolder ? `your home (${teamFolder})` : "your home";
  return `${filePath} was not found in your home or could not be read. A relative path starts at ${home}, not at the folder a shell command ran in.`;
}

/** attach_file was given an absolute path that does not start at the bot's home. */
export function attachFileOutsideHomeError(filePath: string): string {
  return `${filePath} was not found. Only files in your home can be attached, and an absolute path like this one is looked up inside your home. If the file is elsewhere on the computer, copy it into your home first, then attach the copy.`;
}

/** show_products had nothing it could draw. */
export const NO_PRODUCT_SHOWN = "No product can be shown: each needs a title.";

/** show_products was given links that open no single product. Nothing was shown yet. */
export function notProductPageError(titles: readonly string[]): string {
  return `Nothing shown yet. These link to a search, home or category page: ${titles.join("; ")}. Give each its own product page: search for it, or open the maker's or a store's page for it with web_fetch. If you cannot find one, leave href out. Then call show_products once with every item.`;
}

/** show_products drew some cards without a photo. */
export const PRODUCTS_NO_PHOTO_NEXT =
  "These cards have no photo. Say plainly in your reply which ones, and never make one up.";
