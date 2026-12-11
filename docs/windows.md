# Lares for Windows

The first Windows release is an unsigned x64 installer that runs "This computer" on Docker.

## What works

- `.github/workflows/release-lares-windows.yml` builds `Lares-Setup-<version>.exe` and `latest.yml` on `windows-latest` for every `v*` tag and attaches them to the release that `release-lares-mac` creates. It waits for that release, so push one tag and both workflows run.
- The installer is NSIS, so electron-updater updates it in place. The checked-in `win.verifyUpdateCodeSignature: true` would reject unsigned updates, so the workflow overrides it to `false`. Put it back when the installer is signed.
- Docker detection already handles Windows (`docker-cli.ts`: `docker.exe` on `PATH` or under Program Files, Docker Desktop launch).

## What the person needs

- Windows 10 or 11 on x64, and [Docker Desktop](https://www.docker.com/products/docker-desktop/) with its WSL2 backend. There is no native Windows server: the native stack and its server bundle are Apple silicon only (`nativeStackEligible`), so Windows always uses the Docker Compose stack.
- Local models: the app does not download or run Ollama on Windows (that is Mac only, `ollama-engine.ts` pins `ollama-darwin.tgz`). Install [Ollama for Windows](https://ollama.com/download/windows) yourself; the stack reaches it on `127.0.0.1:11434`. Ollama for Windows uses NVIDIA GPUs through CUDA and AMD GPUs through ROCm. The model picker (`packages/hardware`) reads NVIDIA through `nvidia-smi` and other adapters through Windows video controller queries.
- SmartScreen shows "Windows protected your PC" for an unsigned installer: click More info, then Run anyway.

## Signing options

- Azure Trusted Signing (about $10 a month, needs an organisation or an individual verified in a supported country): upstream's `release-desktop.yml` already has the `azureSignOptions` flow with GitHub OIDC and no stored secret.
- An OV certificate removes the "unknown publisher" name, but SmartScreen reputation still builds slowly; an EV certificate gets reputation at once and costs the most.
- After signing, set `verifyUpdateCodeSignature` back to `true` and bind `publisherName`.

## Left to do

- Run the installer on a real Windows machine; this was only built and checked for YAML and tests on Linux.
- Have the app offer to download Ollama on Windows, or ship the Windows Ollama build like the Mac one.
- Check the voice (Kokoro) service and the page-app launchers on Windows.
- Add the Windows download to the website.
