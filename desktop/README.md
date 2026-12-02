# OpenCut for Windows

A desktop build of the OpenCut editor. It runs the web app's production server
inside a native window, so there is no browser, no localhost tab, and no
terminal to keep open.

## Download

Grab one of the files from the repository's **Releases** page:

| File | What it is |
| --- | --- |
| `OpenCut-<version>-portable.exe` | Single file. Double-click and it runs; nothing is installed. |
| `OpenCut-Setup-<version>.exe` | Installer. Adds Start Menu and Desktop shortcuts and an uninstall entry. |

Requires 64-bit Windows 10 or 11. The builds are unsigned, so SmartScreen may
show "Windows protected your PC" the first time - choose **More info** ->
**Run anyway**.

Projects are stored on your machine in `%APPDATA%\OpenCut` and are never
uploaded. Uninstall from Settings -> Apps (it asks you to confirm); your
projects stay in place.

## How it works

`main.cjs` starts the Next.js standalone server on a fixed loopback port
(`127.0.0.1:47821`), waits for `/api/health`, then opens the editor in an
Electron window. The port is fixed on purpose: browser storage is keyed by
origin, so changing it would make saved projects appear to vanish.

A splash window appears immediately, then the editor loads once the server is
ready (about 2-4 seconds on a typical machine).

## Build from source

From the repository root:

```sh
bun install                 # web dependencies (hoisted linker, see bunfig.toml)
cd desktop
bun install
node scripts/package.cjs
```

Output lands in `desktop/release/`:

- `win-unpacked/` - unpacked app
- `OpenCut-<version>-portable.exe`
- `OpenCut-Setup-<version>.exe`

`node scripts/package.cjs --skip-build` reuses an existing web build.

The first `electron-builder` run downloads roughly 50 MB of packaging tooling.
Exe icons and version metadata are applied afterwards with `rcedit`, so builds
work without Windows Developer Mode or admin rights. The files are unsigned.

To install that build locally, run `release/OpenCut-Setup-<version>.exe` (one
click; removes itself from Settings -> Apps, keeping your projects). You can
also run `release/OpenCut-<version>-portable.exe` or
`release/win-unpacked/OpenCut.exe` directly without installing anything.

## Releases from CI

`.github/workflows/desktop-release.yml` builds the app on `windows-latest` and
attaches both `.exe` files to a GitHub Release when you push a tag:

```sh
git tag v1.0.0
git push origin v1.0.0
```

It can also be started manually from the Actions tab.

If you would rather not tag, make a Release on GitHub yourself and attach
`desktop/release/OpenCut-Setup-<version>.exe` and
`desktop/release/OpenCut-<version>-portable.exe` to it. The exes are
self-contained, so that is the whole publishing step.

## Limitations

This wraps the archived `opencut-classic` codebase. Accounts, cloud sync and
stock sound search need Postgres, Redis and API keys, so they are inactive in
the desktop build; local editing and export work normally.

If your system sets a global `NODE_OPTIONS` environment variable, Electron may
refuse to launch the app. Start it once without that variable set, or remove it
from your environment.
