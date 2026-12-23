# Email and calendar accounts

Connect your mail and calendar with an app password, so bots can work with them. These use the open
standards IMAP, SMTP and CalDAV and need no app catalog. **Gmail** and **Google Calendar** are
also listed on their own in **Integrations**, where you sign in with Google; a self-hosted server or
the desktop app first needs a [Google OAuth client](./self-host-integrations.md).

## Connect

Ask your bot to connect your email or calendar, or add **Other email account** or **Other calendar account** in
**Integrations**. Enter your address and check the **Provider**; it is chosen for you when Lares
knows the address. Choose **Other** to type your server's addresses.

Most providers want an **app password**: a separate password you create for Lares and can revoke
without changing your own. The form links to your provider's instructions.

| Provider                        | Email                                                   | Calendar                                 |
| ------------------------------- | ------------------------------------------------------- | ---------------------------------------- |
| Gmail                           | Yes, with an app password                               | No. Google Calendar needs Google sign-in |
| iCloud                          | Yes                                                     | Yes                                      |
| Yahoo                           | Yes                                                     | Yes                                      |
| Fastmail                        | Yes                                                     | Yes                                      |
| Outlook, Hotmail, Microsoft 365 | No. Microsoft no longer accepts passwords for mail apps | No. Outlook has no CalDAV                |
| Other                           | Any server with IMAP and SMTP over TLS                  | Any CalDAV server over HTTPS             |

For Google Calendar and Outlook, use an app catalog if your server has one, or add an MCP server.
See [Connect apps](./integrations.md).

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
