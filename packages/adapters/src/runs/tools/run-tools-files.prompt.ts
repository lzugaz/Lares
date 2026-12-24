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
export const NO_PRODUCT_SHOWN =
  "No product can be shown: each needs a title and a photo at an https address, and no photo could be read from a product page. Open the pages with web_fetch for their photos, or give the options in your reply with prices and links.";

/** show_products drew some of the products. */
export const PRODUCTS_NOT_SHOWN_NEXT =
  "These have no photo, so no card shows them. Give them in your reply with prices and links.";
