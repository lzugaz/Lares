export const NO_BROWSER_INSTALLED =
  'No browser is installed on the user\'s computer that bots can use. Tell them to install Google Chrome or Microsoft Edge, or to turn off "Let bots use this computer" in Settings > Computers so bots get their own computer with a browser.';
export const BROWSER_NOT_STARTED =
  "The bot's browser window could not be opened on the user's computer. Try once more; if it fails again, ask the user to close any leftover bot browser window and restart Lares.";
export const STALE_REF =
  "Stale element ref: the page has changed since that snapshot. Use a ref from the page below.";
export const SAVED_VALUES_UNAVAILABLE =
  "Saved logins, codes, cards and pay tokens are not typed into the browser on the user's own computer. Ask the user with ask_user to type it in the open browser window themselves, then continue. The browser stays signed in afterwards.";
export const ENTER_NOT_TYPED =
  "type does not press Enter. Type the text without line breaks, then click the page's own button.";
export const NOT_A_FIELD =
  "That element does not take text. Click it instead, or pick a field from this snapshot.";
export const NO_OPTION = "No option of that dropdown matches. Use one of the options it lists.";
export const UPLOAD_OUTSIDE = "Upload files must be existing files inside your folder or shared/.";
export const DOWNLOAD_FAILED = "The file could not be saved.";
export const PURCHASE_CHANGED =
  "The page changed since the user approved this purchase, so the click was not made. Call browser_act again with only this click; that asks the user again.";
export const PURCHASE_REFUSED =
  "This click would complete a purchase, so the user must approve it. Call browser_act again with only this click; that asks the user.";
export const PURCHASE_AMBIGUOUS =
  "The checkout total is ambiguous. Ask the user to verify the price and complete the payment themselves in the open browser window.";
export const PAGE_UNANSWERED =
  "The page did not answer in time. Take a new snapshot before continuing; do not repeat a step that may have run.";

export function dialogOpenNote(type: string): string {
  return `The page has a ${type} dialog open in the browser window. Ask the user to answer it there, then continue.`;
}

export function dialogClosedNote(type: string, message: string): string {
  return `The page showed a ${type} dialog, which was dismissed without agreeing to it: ${JSON.stringify(message.slice(0, 300))}.`;
}

export function newTabNote(url: string): string {
  return `A new tab opened, and page tools now read it: ${url.slice(0, 500)}.`;
}

export function controlsCutNote(shown: number, all: number): string {
  return `[controls: showing ${shown} of ${all}. Snapshot with a query to find the rest.]`;
}

export function textCutNote(shown: number, all: number): string {
  return `[page text: showing first ${shown} of ${all} characters]`;
}

export function matchesNote(query: string, shown: number, all: number): string {
  const label = JSON.stringify(query);
  if (!all) return `[no controls match ${label}]`;
  return shown < all
    ? `[controls matching ${label}: showing ${shown} of ${all}]`
    : `[controls matching ${label}]`;
}
