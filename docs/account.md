# Account and billing

Manage your sign-in, preferences, data and plan.

Open **Settings** from the account menu (your avatar at the bottom of the sidebar).

## Preferences

**Settings → General** holds your name, **Appearance** (light, dark or system), **Sidebar density**,
**Language** and **Timezone**. Routines run on your timezone.

Under **Advanced**:

- **Send with Enter**: on by default on desktop, off on touch devices.
- **Stream replies**: show replies as they're written.
- **Show tool activity**: list the tools a bot used under its reply. Off by default.
- **Load web images automatically**: show images from outside sites in chat.

When you open an outside link from a chat, Lares asks first. Choose **Always open** for a site you
trust; those sites are listed under **Trusted sites**, where you can remove them.

## Privacy mode

Turn on **Keep everything on this computer** in **Settings → General → Privacy** to block hosted
models, web access, online apps, outgoing email and messages, cloud computers and telemetry. A lock
in the sidebar shows it is on. Chats need a [model](./models.md) that runs on your computer.

## Sign-in and security

Under **Security** you can **Change password** and **Add passkey** to sign in with your device
instead of a password. Some actions, such as exporting data, ask you to confirm it's you first.

You can stay signed in to multiple accounts at once (up to 10 on web and desktop) and switch
between accounts and saved servers from the account menu on web and desktop, or from the inbox
title menu and Settings on mobile.

## Credentials

**Settings → Vault** lists the API keys and website logins your bots can use. Protected values
show only after you confirm it's you.
You can add one, replace its value, or remove it. See [Reusable credentials](./bot-secrets.md).

## Organizations

Keep work and personal use apart, each with its own bots and billing. The account menu names the
organization you're in; open it to switch to another or choose **New organization** (on mobile, the
**Organization** row under **Account**). Rename or delete the current one in
**Settings → Organization**; deleting one cancels its plan and removes its bots and data.

To bring your team in, open **Members** there (on mobile, the **Organization** row under
**Account**, then **Organization settings**), enter an email and choose **Invite**. Each person
gets a private space of their own; [share a space](./spaces.md#share-a-space) to work together.
The owner and admins invite people, change roles and remove members.

## Usage

On web and desktop, **Settings → Usage** shows runs, tokens and cost by model, along with
remaining allowance and reset times for connected ChatGPT and Claude subscriptions (with a refresh
button per connection). On mobile, **Settings** shows a **Usage** summary and subscription
allowances under **Account**. For a breakdown by model, type `/` at the start of a draft
in a bot chat and choose **Settings: Usage**.

## Your data

In **Settings → General**:

- **Export data** downloads a zip of your account: every space's chats, files and bot workspaces,
  including your private per-member chats and memory in shared spaces. See
  [Move to another computer](#move-to-another-computer).
- **Import data** loads an export (private per-member chats are restored for bots you created).
  Each space arrives as a new space; nothing you already have is replaced.
- **Import an agent** brings in an OpenClaw, Hermes, ChatGPT, Grok Bot or Lares `.zip` export. See
  [Import an agent](./import-an-agent.md).
- **Delete account** emails you a code, then permanently deletes your account and data.

## Move to another computer

Choose **Export data** on the old computer and **Import data** on the new one.

The export holds your spaces and groups, bots, chats and attachments, files, memory, routines,
pages, collections, [tables](./tables.md), skills, the board, settings such as timezone, language
and Labs, and the rules that make bots ask or refuse.

**Include passwords and keys** adds your model and voice API keys and your
[Vault](./bot-secrets.md). Choose a passphrase of at least 12 characters: they are encrypted with
it (scrypt and AES-256-GCM), and there is no way to recover it. The rest of the zip is not
encrypted, so keep the file private either way. When you import, enter the passphrase, or choose
**Import without them**.

After an import, Lares lists what is left to do:

- **Sign in again** to integrations, MCP servers and model subscriptions. Those sign-ins only work
  where they were made.
- **Add these keys again**, if the export had no passwords and keys.
- **Reconnect messaging** apps.
- **Choose these folders again** for folders on the old computer that bots could read.
- **Download these local models**. Models are too large to put in the export.

Routines arrive paused. Rules that let bots act without asking are not carried over. Also left
out: private chats, other people's private items, share links, devices and passkeys, billing and
usage, activity history, computers and browser profiles, and files over 8 MB in a bot's workspace.

## Billing

Billing applies only on a server whose operator has turned it on; on your own server there is no
subscription. Where it is on, **Settings → Billing** shows your plan, when it renews and the
computer hours left. Choose **Manage** to change it.

- **Use my subscription or API key**: connect a supported [model subscription](./model-subscriptions.md)
  or [model provider](./models.md) key. Your provider's allowance and billing apply.
- **Use Lares credits**: model usage is paid from **Monthly credits** included in the plan. Choose
  **Add credits** for more. Monthly credits expire at renewal; credits you add don't.

Cloud computers start at Standard size. On plans that offer larger sizes, choose **Computer size**
in **Settings → Computers** to size all your bots' computers, in every Space. A Space's own settings
page can set a different size for that Space; the organization owner makes that choice. Each
computer changes size the next time it starts, and never above what its plan allows. Large uses
twice the allowance per hour, and
Extra large uses four times as much. Where computer sizes are available, **Billing** shows the
hours left and usage by computer in Standard hours.

**Invite friends** in the account menu gives you a link. You get a free month for each friend who
starts a trial.

> [!NOTE]
> A self-hosted server has no billing. See [Self-hosting](./self-host.md).
