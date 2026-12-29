# Lares for Windows

The Windows release is an x64 installer that runs "This computer" on Docker. It is signed once you set up SignPath (free) or Azure Trusted Signing (paid), and unsigned until then.

## What works

- `.github/workflows/release-lares-windows.yml` builds `Lares-Setup-<version>.exe` and `latest.yml` on `windows-latest` for every `v*` tag and publishes them on that tag's GitHub release. Push one tag and both the Mac and Windows workflows run; whichever finishes first publishes the release and carries over the other system's installer from the previous release until the new one is ready (`scripts/release/publish-release.mjs`).
- The installer is NSIS (one-click, per user), so electron-updater updates it in place. The checked-in `win.verifyUpdateCodeSignature: true` stays on for signed builds, where updates must carry the same publisher name (`SignPath Foundation` for SignPath). The workflow turns it off only for unsigned builds.
- After the release is attached, the `winget` job opens a pull request that adds the version to the Windows Package Manager (`winget install Lzugaz.Lares`). It needs the setup below.
- Docker detection already handles Windows (`docker-cli.ts`: `docker.exe` under Program Files, in Docker's per-user folder `%LOCALAPPDATA%\Programs\DockerDesktop`, or on `PATH`; Docker Desktop launch).

## What the person needs

- Windows 10 or 11 on x64, and [Docker Desktop](https://www.docker.com/products/docker-desktop/) with its WSL2 backend. There is no native Windows server: the native stack and its server bundle are Apple silicon only (`nativeStackEligible`), so Windows always uses the Docker Compose stack.
- Local models: the app does not download or run Ollama on Windows (that is Mac only, `ollama-engine.ts` pins `ollama-darwin.tgz`). Install [Ollama for Windows](https://ollama.com/download/windows) yourself; the stack reaches it on `127.0.0.1:11434`. Ollama for Windows uses NVIDIA GPUs through CUDA and AMD GPUs through ROCm. The model picker (`packages/hardware`) reads NVIDIA through `nvidia-smi` and other adapters through Windows video controller queries.
- An unsigned installer makes SmartScreen show "Windows protected your PC": click More info, then Run anyway. Signing (below) is what removes this.
- **Smart App Control** (Windows 11, under Windows Security, App & browser control) blocks unsigned apps with no way to allow a single one. Lares can be installed or updated there only once it is signed, or while the person has Smart App Control off. Turning it off lowers protection for every app, so it is their choice. Current Windows 11 updates let it be turned on again; older ones need Windows reinstalled for that.

## Set up Docker for me

When Docker is missing, setup in the installer build offers to install it (`this-computer/docker-setup/`). The Store build does not, because its listing promises to download no other Windows program.

- It runs only after a screen that says what Docker Desktop is, links its terms and gives the size. Lares never passes `--accept-license`: Docker asks for that itself.
- It downloads from `desktop.docker.com` over HTTPS and refuses any redirect, into `docker-setup` in the app's data folder, which is emptied before and after.
- It runs the file only if Windows finds its signature valid and its signer's name and organization are `Docker Inc`. The file is held open against writes from the check to the start. If Docker renames its signer, setup refuses the file and offers the download link.
- With a working WSL it installs for this account only (`install --user --quiet`), which needs no administrator. Without one it installs for all users (`install --quiet`), so Windows asks for permission and the installer can add WSL, usually followed by a restart.
- **Cancel** stops the download or the check. A running installer is left to finish, also when Lares is closed.

winget was not used: it may be missing, reports progress only as console text, and would have us accept package agreements for the person.

## If setup does not get past Docker

Setup looks for Docker again by itself. **Check again** looks at once.

- **Lares still asks you to download Docker Desktop after you installed it.** Quit Lares from the tray and open it again, which is needed if you installed Docker into a folder you chose yourself.
- **Docker is open but not answering.** After three minutes, setup offers **Restart Docker** (see below).
- **Docker Desktop is not running.** Press **Open Docker Desktop**, accept the service agreement, and wait until Docker says the engine is running.
- **Docker asks to update WSL, or its engine never starts.** Run `wsl --update` in PowerShell, then restart the computer. If WSL was never set up, run `wsl --install` as an administrator. Virtualization must be on in the BIOS/UEFI.
- **The installer asks you to restart or sign out.** Do it, then open Lares. Setup carries on from where it was.
- **Your Windows account cannot use Docker.** Have an administrator run `net localgroup docker-users <your user> /add`, then sign out and back in.

## When Docker stops answering

`device /dev/sdd is not usable: device or resource busy` means Docker's data disk is still attached inside WSL while its engine starts again. A full Windows drive is one way to get there: Docker's disk file cannot grow while an image is unpacked and the engine dies. Other causes are not ruled out.

- Lares never opens Docker Desktop while one of its processes runs, and never ends one.
- If the engine goes away while Lares downloads or starts its services, setup waits and carries on. Downloaded layers are kept. After two such resumes it shows the failure with **Retry**.
- **Restart Docker** closes Docker Desktop with `docker desktop stop` (Docker Desktop 4.37 or newer; otherwise setup asks you to quit it), runs `wsl --shutdown`, waits until WSL runs nothing, then opens Docker Desktop. It also closes your other WSL windows. Nothing is unregistered, reset or deleted.
- Lares does the same by itself at most once each time it runs, and only when `wsl --list --running` shows nothing but Docker's own distributions: one minute after Docker's log reports the busy disk, or after ten minutes of errors with no such report. It never does with less than 1 GB free.

## Disk space before an update

Before downloading a release, Lares asks the registry which layers the missing images have that no image here has, counts their download and unpacked size, adds 2.5 GB of headroom, and compares that with the free space on the Windows drive (1 GB is 1024³ bytes, as Explorer counts). When that is short it removes the images of older releases that no container uses, including the one otherwise kept for going back, and stops with the needed and free amounts. An update that shares its layers asks for little. When the registry does not answer within 20 seconds, an update is tried if 4 GB is free, and a first setup asks for about 16 GB. Space freed inside Docker's disk file is not counted, since Docker may grow the file before using it. The download is cancelled if the drive's free space falls below 2 GB. Nothing is stopped or replaced, so the previous release's containers keep running; the newer app does not open them.

## Disk space after updates

Once a new version is running, Lares removes the Docker images of older versions, keeping the one that ran before it, so going back needs no download. It removes only its own release images, never volumes, your other images, or an image a container still uses. A bot's computer that has not started since an update keeps its old image until it does.

Docker reuses the freed space for later downloads, but Windows may not show more free space: Docker Desktop keeps everything in one virtual disk file, which grows as needed and does not shrink by itself. Making it smaller means compacting that disk, which needs administrator rights and stops every container, so Lares does not do it.

## Signing in

Windows uses the same local-owner sign-in as the Mac app: the app keeps a private stack token in its data folder, passes it to the Compose stack as `LARES_DESKTOP_STACK_TOKEN`, and signs in as the owner with a key derived from it, in a request header, never in a URL. There is no login or sign-up screen and no sign-out. An existing email account made before this is kept as the owner. If a window's session ends, the app signs in again when the window is next focused.

## Sign the installer

Signing is optional and the workflow picks the first route that is fully configured: SignPath, then Azure, then unsigned. Prices and screens change, so follow the current pages where they differ from this.

### Free: SignPath Foundation

SignPath gives free code signing to open source projects. Its certificate is issued to "SignPath Foundation", so the publisher shown is not your own name. The project must publish a code signing policy, which is in the README.

1. Apply with the answers in [signpath-application.md](./signpath-application.md). Approval is manual and can take a while.
2. In SignPath, create a project for Lares, an artifact configuration and a signing policy (for example `release-signing`), and a CI user with an API token that may submit to that policy. Link the project to this GitHub repository as a trusted build system.
3. Suggested artifact configuration. GitHub delivers the artifact as a zip, and the installer is the only file in it:

   ```xml
   <artifact-configuration xmlns="http://signpath.io/artifact-configuration/v1">
     <zip-file>
       <pe-file path="Lares-Setup-*.exe">
         <authenticode-sign/>
       </pe-file>
     </zip-file>
   </artifact-configuration>
   ```

   This signs the installer only. The app executable and the uninstaller inside it stay unsigned, because the installer is signed after it is built. Signing those too means signing `win-unpacked` first and packaging with `--prepackaged`, which the workflow does not do yet.
4. In the GitHub repository, open Settings, Secrets and variables, Actions, and add:
   - Secret: `SIGNPATH_API_TOKEN`.
   - Variables: `SIGNPATH_ORGANIZATION_ID`, `SIGNPATH_PROJECT_SLUG`, `SIGNPATH_SIGNING_POLICY_SLUG`, and optionally `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG` (leave it unset to use the project's default configuration).
5. Push a `v*` tag. The workflow builds an unsigned installer bound to the publisher `SignPath Foundation`, uploads it as the `lares-windows-unsigned` artifact, waits for SignPath to sign it, checks the signature, rewrites `latest.yml` with the signed file's sha512 and size, and drops the old blockmap (so updates download the full installer). If the signing policy requires manual approval, approve the request in SignPath; the job waits up to an hour.

### Free: winget

winget does not sign anything, but the installer is hash-checked and SmartScreen trusts packages installed through it, so it is a good free route to users. The manifest templates are in `packaging/winget/`. Docker Desktop is mentioned in the description and not declared as a winget dependency, because a dependency would make winget install Docker Desktop (a large, admin-level install that needs WSL setup) for everyone, including people who only connect to their own server.

One-time setup:

1. Fork [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) under the `lzugaz` account.
2. Create a classic personal access token with the `public_repo` and `workflow` scopes and save it as the repository secret `WINGET_TOKEN`. Fine-grained tokens do not work with the action.
3. Submit the first version by hand, because the action only updates a package that already exists. After the first tag, download the `winget-manifests` artifact from the workflow run (the version and sha256 are already filled in) and open a pull request that adds its three files under `manifests/l/Lzugaz/Lares/<version>/` in your fork. On a Windows machine, `wingetcreate new <installer url>` followed by `wingetcreate submit` does the same. Wait for it to merge.

After that, every tag opens the pull request by itself. Until the package exists, or while `WINGET_TOKEN` is empty, the `winget` job only prints a notice.

### Paid: Azure Trusted Signing

Microsoft's Trusted Signing (now also called Artifact Signing) costs about $9.99 a month on the Basic plan. The release workflow signs the installer and the app with it once the settings in step 7 exist and SignPath is not configured.

1. Create an Azure account at azure.microsoft.com and add a subscription with a payment method.
2. In the Azure portal, search for "Trusted Signing" (or "Artifact Signing") and create an account. Pick a resource group, a region and the Basic plan. Note the account name and the region, because the endpoint depends on the region.
3. Open the account, go to Identity validations and start a new one. Choose Individual if you sign as a person, or Organization for a company. Enter your legal name and address and complete the ID check. Availability is limited: Individual validation is only offered in some countries, and Organization validation has its own list and requirements. Check Microsoft's current list before paying for anything. Approval can take from minutes to several days.
4. When the validation is approved, go to Certificate profiles and create a profile of type Public Trust linked to that validation. Note the profile name.
5. In Microsoft Entra ID, create an App registration (any name, for example "lares-signing"). Copy its Application (client) ID and Directory (tenant) ID. Under Certificates & secrets, create a client secret and copy its value at once, because it is shown only once. Secrets expire, so note the date.
6. Open the Trusted Signing account, go to Access control (IAM), and add the role "Trusted Signing Certificate Profile Signer" (it may show as "Artifact Signing Certificate Profile Signer") for that app registration.
7. In the GitHub repository, open Settings, Secrets and variables, Actions, and add:
   - Repository secrets: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`.
   - Repository variables: `TRUSTED_SIGNING_ENDPOINT` (the regional URL for your account, for example `https://eus.codesigning.azure.net`), `TRUSTED_SIGNING_ACCOUNT` (the account name), `TRUSTED_SIGNING_PROFILE` (the certificate profile name) and `WINDOWS_PUBLISHER_NAME`.
   - `WINDOWS_PUBLISHER_NAME` must match the certificate's subject common name (CN) exactly. For an individual this is the legal name from the validation; the certificate profile in Azure shows the exact subject. If it is wrong, installed apps refuse updates.
8. Push a `v*` tag, or run the workflow by hand from a branch. The build log says "Signing with Azure Trusted Signing." when all seven settings are found, and warns that the installer is unsigned when any is missing.

What to expect from any signing route: it replaces "Unknown publisher" with the signer's name. A new certificate has no reputation yet, so SmartScreen may still show a warning for a short time until enough people have installed it.

## Microsoft Store

The Store package is a second package of the same app. The NSIS installer above does not change. Microsoft signs what the Store delivers, so Smart App Control accepts it without a certificate of your own.

`.github/workflows/store-lares-windows.yml` builds it on every `v*` tag, on a push that touches it and by hand. It keeps `Lares-Store-<version>.appx` in the `lares-store` artifact, then installs a test-signed copy on Windows and runs the Windows App Certification Kit. To build it on a Windows machine: `pnpm --filter @lares/desktop pack:store` (output in `apps/desktop/out/store`).

### First submission

1. The app is reserved in [Partner Center](https://partner.microsoft.com/dashboard) as **uselares**. Its identity is `build.appx` in `apps/desktop/package.json`, copied exactly from **Product management**, **Product identity**. A fork needs its own reservation and values. They are not secrets.
   - `identityName`: Package/Identity/Name
   - `publisher`: Package/Identity/Publisher, starting with `CN=`
   - `publisherDisplayName`: Package/Properties/PublisherDisplayName
   - `displayName`: the reserved name. Windows also shows it in the Start menu.
2. Run the workflow and download the `lares-store` artifact.
3. In the submission, upload the `.appx` under **Packages** and paste the listing from [store-listing.md](./store-listing.md). Answer the `runFullTrust` question and fill **Notes for certification** from the same file. Read its list of what could get the app refused before you submit.

Later versions: run the workflow for the release tag and upload the new package in a new submission. The Store version is the app version with the first number raised by one and a `0` added (0.1.15 is `1.1.15.0`), because the Store does not accept a version that starts with 0 and keeps the fourth number for itself.

### How the Store build differs

- **Data** is in `%USERPROFILE%\.lares-desktop`, not `%APPDATA%\Lares`. Windows keeps what a Store app adds under AppData in a private folder and deletes it on uninstall, and that would take `stack\.env` with the `ENCRYPTION_KEY` for the data in Docker's volumes.
- **Updates** come from the Store. The app has no update button that does anything, and it never downloads an installer.
- **Screen control** uses the pinned `agent-desktop.exe` inside the package (Apache-2.0, licence beside it) and downloads nothing.
- **Pages installed as apps** are not offered: their shortcuts would point into a folder that changes with every update.

### Both versions on one computer

- On the first start of the Store version, when `.lares-desktop` does not exist and `%APPDATA%\Lares` does, it copies that folder without caches and lock files. The original is never changed, and an existing `.lares-desktop` is never overwritten. If the copy fails, the app says so and quits, and nothing half copied stays behind.
- Both use the same Docker project and volumes, so each refuses to start while the other is open.
- After the first start the two folders go their own ways. Settings changed in one do not show in the other.
- **Store version first, normal one later:** when `%APPDATA%\Lares` has no `stack\.env` and `.lares-desktop` does, the normal version copies `.lares-desktop` in, so it opens the same data. A folder it already had is kept as `Lares.before-store-copy`. When both have a `stack\.env`, nothing changes. Installers released before the Store package do not do this: with those, copy the folder by hand before opening them.
- The other way round is not covered: if `.lares-desktop` already exists without a `stack\.env` and This computer is set up later with the normal version, the Store version does not take it over. Keep using the normal one, or remove `.lares-desktop` so it is copied again.
- Uninstalling either version keeps its data folder and the Docker volumes. Removing `.lares-desktop` by hand removes the keys to the data.

### Privacy page

[privacy.md](./privacy.md) is published at `https://www.uselares.dev/privacy/`. Keep it in step with the app, and change it before you:

- run a Lares server for others: say who you are, what you keep, for how long, and how to ask for deletion.
- offer another contact than public GitHub issues. Some privacy laws expect a private one.

## Left to do

- Run the installer on a real Windows machine; this was only built and checked for YAML and tests on Linux.
- Have the app offer to download Ollama on Windows, or ship the Windows Ollama build like the Mac one.
- Check the voice (Kokoro) and transcription (Parakeet) and the page-app launchers on Windows.
- Add the Windows download to the website.
