# Email and calendar accounts

Connect your mail and calendar with an app password, so bots can work with them. These use the open
standards IMAP, SMTP and CalDAV and need no app catalog.

## Connect

For Gmail, choose **Gmail** in **Integrations**. For the rest, ask your bot to connect your email or
calendar, or add **Other email account** or **Other calendar account** in
**Integrations**. Enter your address and check the **Provider**; it is chosen for you when Lares
knows the address. Choose **Other** to type your server's addresses.

Most providers want an **app password**: a separate password you create for Lares and can revoke
without changing your own. The form links to your provider's instructions.

| Provider                        | Email                                                   | Calendar                     |
| ------------------------------- | ------------------------------------------------------- | ---------------------------- |
| Gmail                           | Yes, with an app password or Google sign-in             | With Google sign-in          |
| iCloud                          | Yes                                                     | Yes                          |
| Yahoo                           | Yes                                                     | Yes                          |
| Fastmail                        | Yes                                                     | Yes                          |
| Outlook, Hotmail, Microsoft 365 | No. Microsoft no longer accepts passwords for mail apps | No. Outlook has no CalDAV    |
| Other                           | Any server with IMAP and SMTP over TLS                  | Any CalDAV server over HTTPS |

For Outlook, use an app catalog if your server has one, or add an MCP server.
See [Connect apps](./integrations.md).

## Sign in with Google

One setup connects Gmail, Google Calendar, Drive, Docs, Sheets and Slides. It is free, and Google
does not need to review anything when only you use it.

1. In **Integrations**, choose **Google Calendar** or **Google Drive**. From **Gmail**, choose
   **Use Google sign-in** in the form.
2. Copy the **Redirect URI** and press **Open Google setup**.
3. On Google's page, keep **Web application** and **Use this client for an AI-powered agent**, add
   the address under **Authorized redirect URIs**, and create the client.
4. Paste the client ID and secret into Lares and press **Continue**.
5. Press **Connect** beside each app you want and allow it on Google's page.

The desktop app signs in through your own browser, because Google refuses sign-in inside other
apps' windows. The redirect URI in the desktop app differs from the one in a browser: to connect
from both, add both to the same Google client.

Google's quick setup is for your own Google account. If a sign-in says the client was not found or
the redirect does not match, choose **Set up again** and check what you pasted.

Only the server's owner sees this: a listed admin or, on a server that lists none, its only
account. Everyone on the server then signs in through the same Google client, each to their own
account.

## What bots can do

- **Email:** search and list, read, save drafts, send, move or archive, and mark read.
- **Calendar:** list events, create, change and delete them.

Sending mail and creating, changing or deleting events ask you first. See
[Approvals](./approvals.md).

## Where your details go

Your password is stored encrypted and is sent only to your mail or calendar server, over TLS. It is
never shown to the model. Mail and events a bot reads are shared with your model provider, like
anything else in a chat.

[Privacy mode](./models.md) turns these connections off along with other online apps.

An account export leaves these passwords out. After importing, connect the accounts again.

## Servers on your own network

A server on this computer or a private network is refused unless the operator sets
`MCP_ALLOW_PRIVATE_ENDPOINT=true` on the API and the worker. The server still needs a certificate
that the computer trusts.
