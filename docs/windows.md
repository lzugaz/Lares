# Lares for Windows

The Windows release is an x64 installer that runs "This computer" on Docker. It is signed with Azure Trusted Signing once you set that up (below) and unsigned until then.

## What works

- `.github/workflows/release-lares-windows.yml` builds `Lares-Setup-<version>.exe` and `latest.yml` on `windows-latest` for every `v*` tag and attaches them to the release that `release-lares-mac` creates. It waits for that release, so push one tag and both workflows run.
- The installer is NSIS, so electron-updater updates it in place. The checked-in `win.verifyUpdateCodeSignature: true` stays on for signed builds, where updates must carry the same publisher name. The workflow turns it off only for unsigned builds.
- Docker detection already handles Windows (`docker-cli.ts`: `docker.exe` on `PATH` or under Program Files, Docker Desktop launch).

## What the person needs

- Windows 10 or 11 on x64, and [Docker Desktop](https://www.docker.com/products/docker-desktop/) with its WSL2 backend. There is no native Windows server: the native stack and its server bundle are Apple silicon only (`nativeStackEligible`), so Windows always uses the Docker Compose stack.
- Local models: the app does not download or run Ollama on Windows (that is Mac only, `ollama-engine.ts` pins `ollama-darwin.tgz`). Install [Ollama for Windows](https://ollama.com/download/windows) yourself; the stack reaches it on `127.0.0.1:11434`. Ollama for Windows uses NVIDIA GPUs through CUDA and AMD GPUs through ROCm. The model picker (`packages/hardware`) reads NVIDIA through `nvidia-smi` and other adapters through Windows video controller queries.
- An unsigned installer makes SmartScreen show "Windows protected your PC": click More info, then Run anyway. Signing (below) is what removes this.

## Sign the installer (Azure Trusted Signing)

Microsoft's Trusted Signing (now also called Artifact Signing) costs about $9.99 a month on the Basic plan. The release workflow signs the installer and the app with it once the settings in step 7 exist. With none of them set, it builds unsigned as before. Prices and screens change, so follow Microsoft's current pages where they differ from this.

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

What to expect: signing replaces "Unknown publisher" with your name. A brand-new certificate has no reputation yet, so SmartScreen may still show a warning for a short time until enough people have installed it. There is no guaranteed date for that. Signing is what removes the warning in the end.

Alternatives: an OV or EV certificate from another authority also works but costs more and needs a hardware token or a cloud signing service.

## Left to do

- Run the installer on a real Windows machine; this was only built and checked for YAML and tests on Linux.
- Have the app offer to download Ollama on Windows, or ship the Windows Ollama build like the Mac one.
- Check the voice (Kokoro) service and the page-app launchers on Windows.
- Add the Windows download to the website.
