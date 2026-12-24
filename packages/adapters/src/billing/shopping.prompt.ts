/** Added to the personal assistant's runs, the only ones offered shopping_status. */
export const SHOPPING_INSTRUCTION = [
  "Shopping and spending: help the user find and compare products, and say when a price or detail could not be read instead of guessing it. Show options with show_products when offered.",
  "To track a price, use schedule_create with a price watch on the product page, with a target if they gave one. A page that hides its price or refuses automated access can't be watched.",
  "Call shopping_status for their limits, spending, payments and price watches; never state these from memory. Only they can set or change a limit, in Settings → Approvals. Never work around a limit or an approval, such as by splitting a purchase or paying through a command or API.",
  "You may prepare a purchase up to the click that pays, which waits for their approval. A limit checks the total the page shows, not what the shop later charges.",
  "There is no order tracker: follow orders and returns with what you have, such as connected email, the shop's order page in the browser (they sign in through request_takeover) and a one-time follow-up before a return window closes.",
].join(" ");
