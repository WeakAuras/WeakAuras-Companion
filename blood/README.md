# WeakAuras Companion in Blood

The Companion rewritten in [Blood](https://github.com/anomalyco/blood). The
Electron app in the rest of this repository still works and is not used by this
one, except as the source of the texts and pictures.

## Commands

Install Blood 0.0.27 (the version `package.blood` pins), then in this folder:

```bash
blood test                                              # unit tests, no network
blood check                                             # types and ownership
node tools/build.mjs companion.exe                      # release build
blood build companion.preview.main --dev -o preview.exe
./preview.exe <folder>                                  # every page as a PNG
node tools/gen.mjs                                      # after a change to ../i18n, the pictures or the version
```

`strings.blood`, `assets.blood`, `version.blood` and the version in
`package.blood` are written by `tools/gen.mjs`. Don't edit them by hand.

## Trying it without touching your own WoW

Set `WA_COMPANION_HOME` to an empty folder. The Companion then keeps its
settings and backups there, doesn't look for WoW, doesn't read the Electron
app's settings, and leaves autostart and the `weakauras-companion://` link
alone. Point it at a copy of a WoW folder. It needs `Data` and
`_retail_/WTF/Account/<name>` to be recognised.

Without that variable, settings live in
`%APPDATA%/weakauras-companion-blood`, and the Electron app's are read once and
left as they are.

## GIF search

Searching for GIFs uses [KLIPY](https://klipy.com/developers) and needs an app
key from <https://partner.klipy.com/>. The search button is hidden without one.
Opening a GIF from disk always works.

- **Release builds** take the key from `KLIPY_API_KEY`. `tools/build.mjs` puts it
  into a temporary copy of the sources, so leave `APP_KEY` in `klipy.blood`
  empty. In CI it is the repository secret of that name, used for pushes to
  `main` and tags but not for pull requests. Anyone can read the key out of the
  finished exe.
- **While developing**, set `WA_COMPANION_KLIPY_KEY` when you start the app. It
  wins over the built-in key.

## Where things are

| File | What it does |
| --- | --- |
| `main` | Window, tray, single instance, and four lanes of background work |
| `app` | The state, and what every message does to it. No side effects |
| `view` | Draws the state |
| `worker` | The slow jobs: disk, Wago, GIFs |
| `wago` | Checks and downloads from Wago |
| `lua`, `savedvars` | Read WoW's saved variables without running them |
| `addon`, `sanitize` | Write the in-game addon. Everything from outside is quoted here |
| `net` | HTTPS through the system's `curl` |
| `stopmotion`, `klipy` | GIF to TGA, and the GIF search |
| `shell`, `native/` | Tray, dialogs, notifications, autostart (Windows only) |

## Not there yet

- macOS and Linux have no tray icon, dialogs, drag and drop, notifications,
  autostart or single instance, and links and folders don't open
  (`native/shell_none.c`). Neither has been built.
- A new Companion version is announced with a link, not installed.
- There is no installer.
