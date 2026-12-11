# Lares CLI

Chat with your [Lares](https://github.com/lzugaz/lares) bots and delegate tasks from a terminal or script.

## Install

Requires Node.js 24 or later.

```sh
npm install --global @lares/cli
```

## Connect to Lares

In Lares, open **Settings → API keys** and create a key. Run `lares login`
and enter your Lares server URL and API key when prompted.

```sh
lares login
lares bots
```

## Chat and delegate tasks

Use a bot's exact name or the ID shown by `lares bots`. The examples use a bot
named `Research`.

```sh
lares chat Research "Summarize this week's release notes"
lares task create Research "Compare these three vendors and report back"
lares task get TASK_ID
lares task wait TASK_ID
lares task send TASK_ID "Include pricing in the comparison"
```

Replace `TASK_ID` with the ID printed by `lares task create`. Add `--wait` to
`task create` or `task send` to wait in the same command. Add `--json` to bot,
chat, or task commands for machine-readable output. For scripts, set
`LARES_URL` and `LARES_API_KEY` to override the saved login.

Run `lares --help` for command options. See the
[Lares API documentation](https://github.com/lzugaz/Lares/blob/main/docs/bot-api.md)
for more on authentication, tasks, and callbacks.
