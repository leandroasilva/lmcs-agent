# Install LMCS Code

LMCS Code runs coding agents on your computer and lets you control them from its
desktop, web, or mobile app. Set up the machine where the agents will work first.

LMCS Code is a fork of LMCS Code distributed as source and through
[GitHub Releases](https://github.com/leandroasilva/lmcs-agent/releases). There
are no app-store or system package-manager channels.

## Requirements

You need an installed, authenticated provider before starting a thread. You can
launch LMCS Code and configure providers afterwards.

## Command line

The installer downloads a `t3` CLI archive from this repository's GitHub
Releases:

```bash
curl -fsSL https://raw.githubusercontent.com/leandroasilva/lmcs-agent/main/scripts/install.sh | sh
```

On Windows, in PowerShell:

```powershell
irm https://raw.githubusercontent.com/leandroasilva/lmcs-agent/main/scripts/install.ps1 | iex
```

This puts `t3` in `~/.local/bin`. If your shell reports `command not found`
afterwards, that directory is not on your `PATH` yet; the installer prints the
line to add. Set `LMCS_CHANNEL` to follow another release train, `LMCS_VERSION`
to pin an exact version, or `LMCS_RELEASE_BASE_URL` to install from a mirror.

| Task                                             | Command                                                   |
| ------------------------------------------------ | --------------------------------------------------------- |
| Start the server and open the web app            | `t3`                                                      |
| Start the server without a browser               | `t3 serve`                                                |
| Keep it running in the background (macOS, Linux) | `t3 service install` ([details](./background-service.md)) |
| Move to the newest release                       | `t3 update`                                               |
| Remove it again                                  | `t3 uninstall`                                            |

Run `t3 --help` for the full reference.

To work from a source checkout instead — for development or for a platform
without a published archive — follow the [README](../../README.md#getting-started).

### Intel Macs

There is no prebuilt `t3` archive for Intel Macs. To run a server there, build
it from source with Node.js 24:

```bash
git clone https://github.com/leandroasilva/lmcs-agent
cd lmcs-agent
npm run setup
npm run build:desktop
node apps/server/dist/bin.mjs
```

`t3 update` and the background service do not apply to a server run this way;
update it with `git pull` and a rebuild.

## Desktop app

Download the latest release for your platform from
[GitHub Releases](https://github.com/leandroasilva/lmcs-agent/releases). The
desktop app bundles its own server and updates itself from newer releases on
this repository.

### Windows Subsystem for Linux

Choose a WSL distro in **Settings → Connections** to run agents and projects
there. Install the provider CLIs inside that distro. LMCS Code installs its own
server runtime there automatically; the first launch after an app update can
take longer.

### Open a project from a terminal

With the desktop app already running on the same machine:

```bash
t3 app
```

This opens a new thread for the current directory, adding the project if needed.
Pass a path, such as `t3 app ../my-project`, to open another directory. It requires
the desktop app, so a standalone server or an SSH session is not enough. If the
command cannot reach the app, start or update the desktop app and try again.

## Mobile app

The mobile app is not published to app stores; build it from source:

- iOS: [sideload the IPA with AltStore](./ios-sideload.md).
- Android: build and install from `apps/mobile` with `vp run android:dev`, or
  produce an APK through EAS. Push delivery additionally needs the Firebase and
  relay setup in [Android notifications](../operations/android-notifications.md).

The phone connects to a server on another machine. Follow
[remote access](./remote-access.md) to link it through LMCS Connect or a pairing URL.

If the app crashes during launch, open Settings → Diagnostics on the next launch
that succeeds. It lists startup crashes from the last 7 days with the error and
component stack that store crash reports leave out. Copy the report and paste it
into a GitHub issue. Error messages can quote values from the app, so read it over
before sharing.

## Providers

Open **Settings → Providers** in the web or desktop app, select the environment,
and enable the provider you want. Installation, login, and configuration belong
to that environment's machine, even when you connect from a phone or another
computer.

For Codex, Claude Code, and OpenCode, **Settings → Providers** can install or
update a global package managed by npm, Bun, pnpm, or Vite+. The same card can
remove a package when LMCS Code identifies its global package manager. Native
installers and other package managers must be managed with their own commands.

| Provider   | Install and authenticate                                                                     |
| ---------- | -------------------------------------------------------------------------------------------- |
| Codex      | Install [Codex CLI](https://developers.openai.com/codex/cli), then run `codex login`.        |
| Claude     | Install [Claude Code](https://claude.com/product/claude-code), then run `claude auth login`. |
| Cursor     | Install [Cursor CLI](https://cursor.com/cli), then run `agent login`.                        |
| Grok Build | Install [Grok Build CLI](https://x.ai/cli), then run `grok login`.                           |
| OpenCode   | Install [OpenCode](https://opencode.ai), then run `opencode auth login`.                     |

Provider CLIs must be on the server's `PATH`. If LMCS Code cannot find one, set its
**Binary path** in provider settings, especially when using a version manager.
Cursor's executable is `cursor-agent`, although its login command is
`agent login`.

LMCS Code warns when a provider version has known compatibility problems with your
release. Check **Settings → Providers** on that environment for the recommended
version or range. When its package manager supports installing a specific version,
you can install the recommendation there. Otherwise use the provider's installer
on the environment's machine. An unlisted version is unverified.

When a provider CLI is behind its latest release, its provider card shows the
available version. **Update now** appears only when LMCS Code can tell which
installer owns the CLI (its own update command, Homebrew, or a global npm, pnpm,
bun, or Vite+ install) and runs that installer. Otherwise update the CLI the same
way you installed it. Homebrew installs compare against the version Homebrew
offers, which can trail the npm release by a few hours.

Add another provider instance for a separate account or configuration. Each
instance can have its own environment variables, such as API keys or a custom
base URL. Mark secret values as sensitive; after saving, LMCS Code does not display
their original values.

For provider-specific setup and accounts, see [Codex](./providers-codex.md),
[Claude](./providers-claude.md), and [OpenCode](./providers-opencode.md).

## Next steps

- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): choose when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Running in the background](./background-service.md): keep a Linux or macOS host available.
- [Updating LMCS Code](./updating.md): update the app and connected servers.
