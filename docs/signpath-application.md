# SignPath Foundation application answers

Answers to paste into the SignPath Foundation open source application form. The form's exact fields may differ, so match each answer to the closest question. Fill in `<your email>` yourself; nothing personal is kept in this repository. See [windows.md](./windows.md) for the setup after approval.

| Question                 | Answer                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| Project name             | Lares                                                                                                |
| Repository URL           | https://github.com/lzugaz/Lares                                                                      |
| Homepage                 | https://github.com/lzugaz/Lares                                                                      |
| License                  | Apache License 2.0 (OSI approved)                                                                    |
| Maintainer               | lzugaz (https://github.com/lzugaz)                                                                   |
| Contact email            | `<your email>`                                                                                       |
| Code signing policy page | The "Code signing policy" section of the README: https://github.com/lzugaz/Lares#code-signing-policy |
| What to sign             | The Windows x64 installer `Lares-Setup-<version>.exe` (NSIS, Authenticode)                           |

## Description

Lares is an open source desktop app that gives you AI bots that each do a job, with their own memory, routines and computer. The bots run on your own machine with local models, or on a server you connect to. On Windows the app runs its stack in Docker Desktop. Lares is a modified version of the Apache 2.0 project Rakazo and keeps its license and notices.

## How releases are built

Releases are built from the public repository only, by GitHub Actions on GitHub-hosted runners. Pushing a version tag such as `v0.1.0` runs `.github/workflows/release-lares-windows.yml`, which builds the installer from the tagged commit, with the version taken from `apps/desktop/package.json` and checked against the tag. The workflow uploads the unsigned installer as a GitHub Actions artifact and submits it to SignPath with the official `SignPath/github-action-submit-signing-request` action, pinned to a commit. It waits for the signed file, checks the signature, and attaches the signed installer and the update feed to the GitHub release. No file is built or modified outside GitHub Actions.

## Team roles

- Committers and reviewers: lzugaz
- Approvers of signing requests: lzugaz

## Privacy

Lares does not send user data anywhere unless the user sets up an integration. By default it only checks GitHub for new releases, pulls its Docker images from `ghcr.io`, and downloads a model from the Ollama registry when the user chooses one. The full statement is in the README.

## Reputation and use

Lares is a new project. It is distributed through GitHub releases and the Windows Package Manager (winget).
