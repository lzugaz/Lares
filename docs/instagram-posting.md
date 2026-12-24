# Post to Instagram

A bot can publish a photo with a caption to your Instagram account through
[Zapier](https://zapier.com). Zapier and Instagram set their own limits and prices.

## What you need

- An Instagram **professional** account (Business or Creator) linked to a Facebook Page. Personal
  accounts can't publish this way. If Zapier doesn't accept a Creator account, switch it to
  Business.
- A Facebook login that can create content on that Page.
- A Zapier account.
- A photo at a public web address (see [The photo](#the-photo)).

## Set it up

1. In Zapier, open **Apps**, choose **Add connection** and pick **Instagram for Business**. Log in
   with Facebook, select your Instagram account and its Page, and allow access.
2. In Lares, open **Integrations**, search for **Zapier**, add it and sign in to Zapier.
3. If your bot can't find the publish action, open [mcp.zapier.com](https://mcp.zapier.com) and add
   **Instagram for Business: Publish Photo(s)** to your MCP server.

## Make sure it asks first

Publishing can't be taken back by Lares, so check both of these:

1. In **Settings → Approvals**, set **Mode** to **Ask** or **Auto**. **Never ask** publishes without
   a card.
2. In **Integrations**, choose **+**, then **Manage MCP servers**. Open Zapier's
   **Tool permissions** and set every tool that writes or publishes to **Ask**. In **Auto**, a tool
   left on **Default** can run without a card.

On the card, check the photo address and the caption, then choose **Allow once**. Don't choose
**Always allow this tool**: later posts would go out without asking. Zapier may run other actions
through the same tool, and they ask too. See [Approvals](./approvals.md).

## The photo

Instagram downloads the photo from the address you give, so the address must:

- start with `https://` and open the image file itself, not a page that shows it. Ordinary sharing
  links from cloud drives open a page.
- work for anyone, without signing in, until the post is published.
- point to a JPEG of at most 8 MB, between 4:5 (portrait) and 1.91:1 (landscape).

**Images that a bot generates, and files you attach to a chat, have no public address**, so they
can't be posted directly. Download the image, upload it to your website or an image host, and give
the bot that address.

## Post

Ask your bot, for example:

> Publish this photo to Instagram: https://example.com/photo.jpg
> Caption: New in the shop today.

Instagram limits how many posts apps can publish in a day.
