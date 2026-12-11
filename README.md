# Lares

**AI teammates that live on your own machine.**

In ancient Rome every household kept its own _Lares_: small guardian spirits that lived in the home,
looked after it and worked for the family. Lares brings that idea to AI. Each bot has a job, its own
memory, routines and computer, and it runs on **your hardware, with local models**. No API keys,
no cloud, no bills.

Lares is open source (Apache 2.0).

## What makes Lares different

- **It knows your machine.** Lares checks your memory and graphics card (NVIDIA, AMD or Apple
  Silicon), recommends the best local model your machine can run, downloads it with
  [Ollama](https://ollama.com) and sets it up. You never have to guess whether a model fits.
- **Local first.** Models run on your computer by default. Your conversations, files and memory
  stay with you. Cloud models are still there if you want them, with your own keys.
- **Real teammates, not a chat box.** Lares bots have:
  - Memory that lasts between conversations
  - Routines on a schedule, from an email or from a webhook
  - Their own computer: a browser, terminal, files and desktop in a sandbox
  - Group chats where bots split the work and check each other
  - Subagents, voice chat, and pages and dashboards they build for you
  - Thousands of app integrations, plus your own MCP servers

## Quick start

**On a Mac with Apple silicon**, paste this in Terminal. It installs Lares in Applications and opens
it. The app is not notarized, and a file fetched this way avoids the "can't be opened" block that a
browser download gets.

```bash
curl -fsSL https://raw.githubusercontent.com/lzugaz/Lares/main/scripts/install-mac.sh | bash
```

Or use Docker:

You need [Ollama](https://ollama.com/download) and Docker (Docker Desktop, OrbStack or Docker Engine).

**1. Start Ollama** and leave it running.

**2. Install Lares:**

```bash
mkdir -p lares && cd lares &&
curl -fsSLO https://raw.githubusercontent.com/lzugaz/lares/main/infra/compose/install-images.sh &&
bash install-images.sh
```

**3. Open [http://127.0.0.1:5173](http://127.0.0.1:5173)**, create your account and choose
**This computer** on the _Connect a model_ step. Lares shows what it found on your machine, picks
a model and downloads it.

> The installer uses Lares's published Docker images, which appear once the first release is
> tagged. Until then, run Lares from source (below).

### Pick a model from the terminal instead

From a source checkout, `pnpm lares:setup` does the same from the terminal and writes the result
into `.env`:

```text
$ pnpm lares:setup

Your machine
  CPU:  AMD Ryzen 9 7950X 16-Core Processor (32 threads)
  RAM:  64.0 GB
  GPU:  NVIDIA GeForce RTX 4070, 12.0 GB VRAM

Models for this machine
  1. Recommended  Qwen3.5 9B (qwen3.5:9b): 7.9 GB, on the GPU, ~37 tokens/s (fast), 32k context, reads images, thinking
  2. Faster       Gemma 4 E4B (gemma4:e4b): 7.5 GB, on the GPU, ~68 tokens/s (fast), 32k context, reads images, thinking
  3. Best quality Qwen3 30B-A3B (qwen3:30b): 21.0 GB, split GPU + RAM, ~36 tokens/s (fast), 32k context, thinking

Choose a model [1-3, Enter = 1]:
```

Options: `--yes`, `--model <id>`, `--vision` (adds a model that reads screenshots), `--dry-run`,
`--json`, `--ollama-url <url>` and `--env-path <path>`. After the download it times a short reply
and tells you when the model is below 8 tokens/s, with a smaller model to try. Run
`pnpm lares:setup --help` for details.

## Run from source

You need Node.js 24.15 or newer (or 26+), pnpm 12 and Docker.

```bash
git clone https://github.com/lzugaz/lares.git
cd lares
cp .env.example .env
```

Fill in the secrets `.env.example` asks for (each says how to generate it), then:

```bash
pnpm install
pnpm sandbox:build
pnpm lares:setup
pnpm dev
```

Open the printed URL, create an account and start your first bot.

## How it works

| Piece                                                | What it does                                                                                                         |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `packages/hardware`                                  | Detects RAM and GPUs, holds the local model catalog, estimates memory and speed for each model, and talks to Ollama. |
| `models.local.status` / `models.local.install`       | Server calls the app uses to check Ollama and the machine, and to download a model with live progress.               |
| Onboarding and **Settings → Models → This computer** | The model picker in the app.                                                                                         |
| Everything else                                      | Bots, memory, routines, computers, integrations and apps.                                                            |

Only the server's owner can download models: the accounts in `LARES_ADMIN_EMAILS`, or the only
account when no admins are named. New installs set `MCP_ALLOW_PRIVATE_ENDPOINT=true` so the app can
reach Ollama on the same machine. Unset it on a public server shared with people you do not trust.

## Documentation

- [Self-hosting](./docs/self-host.md) and [configuration](./docs/self-host-configuration.md)
- [Models](./docs/self-host-models.md), including local model settings
- [Tools and integrations](./docs/self-host-integrations.md)
- [Computers](./docs/self-host-sandbox-providers.md) and [Docker computers](./docs/self-host-docker-computers.md)
- [Production deployment](./docs/self-host-production.md), [backups](./docs/self-host-backups.md)
  and [upgrading](./docs/self-host-upgrading.md)
- [Developer notes](./docs/developer-notes.md) on desktop, mobile and development

## Releasing

Pushing a tag such as `v0.1.0` runs `.github/workflows/publish-server-image.yml`, which publishes
`ghcr.io/lzugaz/lares/app`, `computer` and `updater` images that the installer uses. Make those
packages public in GitHub's package settings so installs can pull them without signing in.

## Code signing policy

Free code signing for the Windows installer is provided by [SignPath.io](https://signpath.io), and
the certificate by the [SignPath Foundation](https://signpath.org). Until signing is set up,
installers are unsigned. Only releases built from this repository by the
[release workflow](./.github/workflows/release-lares-windows.yml) on GitHub Actions are submitted
for signing.

- Committers and reviewers: [lzugaz](https://github.com/lzugaz)
- Approvers: [lzugaz](https://github.com/lzugaz)

**Privacy.** Lares does not send your data to anyone unless you set up an integration. On its own
the app contacts GitHub to check for new releases (turn it off with `LARES_DISABLE_AUTO_UPDATE=1`),
pulls its Docker images from `ghcr.io` when it sets up your computer, and downloads a model from
the Ollama registry only when you choose one. Error reporting is off unless the server owner sets
`SENTRY_DSN`. Cloud models, messaging apps and other integrations talk to their own services only
after you connect them with your own keys.

## Credits and license

Lares is a modified version of [Rakazo](https://github.com/elie222/rakazo) by Elie Steinbock and
contributors, used under the [Apache License 2.0](./LICENSE). See [NOTICE](./NOTICE) for
attributions. Lares is not affiliated with or endorsed by that project.
