# Upstream workflows (not run)

These are Rakazo's GitHub Actions workflows, kept here unchanged so merges from
upstream stay easy. GitHub only runs files in `.github/workflows/`, so none of
these run in Lares. Most of them need Rakazo's own secrets and infrastructure
(production deploys, app store releases, paid build machines, review bots).

To turn one back on, move it into `.github/workflows/` and add the secrets it
names under the repository's Settings → Secrets and variables → Actions.

Lares runs `.github/workflows/lares-ci.yml` on every push and pull request, and
`.github/workflows/publish-server-image.yml`, which publishes
`ghcr.io/<owner>/<repo>/{app,computer,updater}` images when a `v*` tag is pushed.

`.github/workflows/release-lares-mac.yml` is Lares's own release: on a `v*` tag it builds the
ad-hoc signed Mac app and attaches the disk image, update files and native server bundle to the
GitHub Release. It replaces `release-desktop.yml` here, which needs Apple signing.
