# Postybirb

<div style='flex: 1'>
<a href="https://discord.com/invite/FUdN7JCr2f">
<img alt="Static Badge" src="https://img.shields.io/badge/discord-%2323272a?logo=discord">
</a>
<a href="https://github.com/mvdicarlo/postybirb/releases/latest">
<img alt="GitHub Downloads (all assets, latest release)" src="https://img.shields.io/github/downloads/mvdicarlo/postybirb/latest/total">
</a>
<a href="https://hosted.weblate.org/engage/postybirb/">
<img src="https://hosted.weblate.org/widget/postybirb/svg-badge.svg" alt="Translation status" />
</a>
<img alt="GitHub Actions Workflow Status" src="https://img.shields.io/github/actions/workflow/status/mvdicarlo/postybirb/build.yml">
</div>

## About

PostyBirb is an application that helps artists post art and other multimedia to
multiple websites more quickly. The overall goal of PostyBirb is to cut down on
the time it takes to post submissions to multiple websites.

## Features

PostyBirb supports a wide range of websites, see the full list [here](./apps/client-server/src/app/websites/implementations).

- 🌐 Submission templates – Configure default values for each website once, reuse across submissions.
- 🏷️ Tag groups – Save and apply multiple tags at once.
- 🔄 Tag converters – Automatically rewrite tags per website.
- 🔗 Username shortcuts – Tag people on socials easily.
- ♻️ Username converters – Automatically rewrite usernames per website.
- ⚡ Custom shortcuts – Create your own text snippets for descriptions.
- ✍️ Description formatting – Apply bold, italics, color, etc. PostyBirb converts formatting to match each website's capabilities.
- 🚀 Description preview – See how any of the features above with look with website specific formatting applied.
- 📐 Autoscaling – Scales images automatically.
- 📄 File & notification posts – Supports both media uploads and text‑only posts.
- 📅 Scheduling – Post at exact dates or repeating intervals. Login credentials stay on your device, and PostyBirb must be running for scheduled posts to go out - your credentials remain private and under your control.
- 🐳 Docker self‑host / remote – Advanced users can run PostyBirb on their own server with Docker. Scheduled posts work even when your main device is off, and you can access the same instance from multiple devices (e.g., start a draft on desktop, finish and schedule it from a laptop). [Detailed documentation on remote, Docker, and headless setup](./docs/DOCKER.md)
- 👁️ Directory watcher – Automatically creates submissions from matching files without moving them. Open a watcher's **Import history** to forget one or all imported files without deleting them or their submissions. Matching files may be imported again. Files in the old `completed` folder aren't added to import history during an upgrade.

## V4 Initiative

v4 sets out to be more flexible for adding new features and updates not easily
supported on v3. It also aims to be more contributor friendly and ease the
implementation of websites where possible.

## Looking for v3 (PostyBirb+)?

You can find v3 [here](https://github.com/mvdicarlo/postybirb-plus).

## Launch on startup

**Settings > App** can open PostyBirb when you sign in, optionally hidden in the tray.

On Linux this uses an [XDG Autostart](https://specifications.freedesktop.org/autostart/latest/) entry, so the behavior depends on your distribution and desktop environment. Minimal window managers may ignore autostart entries without extra setup, and some desktops (such as stock GNOME) need an extension to show the tray icon. If PostyBirb started hidden and you see no tray icon, launch it again to open the window.

## Translation

![Translation status badge](https://hosted.weblate.org/widget/postybirb/postybirb/287x66-black.png)

PostyBirb uses [Weblate](https://hosted.weblate.org/projects/postybirb/postybirb/) as transltion service

Learn more: [Translation guide](./TRANSLATION.md)

## Contributing

Please write clean code.

Follow [conventional commits](https://www.conventionalcommits.org/en/v1.0.0/)

## Project Setup

1. Ensure your NodeJS version is 24.6.0 or higher
2. Clone project using git
3. Ensure corepack is installed: `npm --global install corepack` (This is tool used for managing package manager's versions)
4. `corepack enable` Makes NodeJS use the yarn version specific to the project (from package.json)
5. `yarn install` Installs dependencies
6. If it fails with `➤ YN0009: │ better-sqlite3@npm:11.8.0 couldn't be built successfully`: <summary>

  <details>
       If you're on windows run

```
winget install -e --id Microsoft.VisualStudio.2022.BuildTools --override "--passive --wait --add Microsoft.VisualStudio.Workload.VCTools;includeRecommended"
```

If you're on linux or other OS please create an issue with log from the unsucessfull build. It will have instructions on which packages are required and we will add them there. But generally it should work out of box if you have C++ compiler installed

  </details>

</summary>

7. `yarn run setup` Installs hooks/husky
8. `yarn start` Starts app (`yarn start --outputStyle=Stream` for live verbose output)
9. If no GUI appears and the output includes an error like `Module did not self-register: '/home/flam/projects/posty-dogpixels/node_modules/better-sqlite3/build/Release/better_sqlite3.node'.`, try `yarn run electron-builder install-app-deps`.

## Common commands

- Run tests/format/lint: `yarn test`/`yarn format`/`yarn lint`
- Build & Package app: `yarn dist`

### Native module mismatch after packaging

Running `yarn dist` (or any `dist:*` variant) calls `electron-builder install-app-deps` as part of the packaging step. This rebuilds native modules (e.g. `better-sqlite3`) for **Electron's embedded Node.js**, which has a different `NODE_MODULE_VERSION` than your system Node.

After packaging, if you run `yarn test` and get an error like:

```txt
The module '...better_sqlite3.node' was compiled against a different Node.js version using NODE_MODULE_VERSION 133. This version of Node.js requires NODE_MODULE_VERSION 137.
```

the fix is to reinstall dependencies, which restores the system-Node-compatible binary:

```bash
rm -rf node_modules && yarn install
```

This is expected behaviour — the packaging step intentionally overwrites the binary for Electron. Tests always need the system-Node binary, so a fresh install after packaging is required before running tests again.

### Recommended Plugins (VSCode)

- Nx Console
- Jest Runner
- Prettier

### Add website

To add a new website [see this guide](./docs/contributing/add-a-website)

## Primary Modules (/apps)

### Client-Server

The "Back end" of the application. This houses all website implementations, data models, user settings,
posting logic, etc.

#### Primary Technologies Used

- NestJS
- Drizzle (sqlite3)

### Postybirb

The Electron part of the application that contains initialization logic and
app setup.

#### Primary Technologies Used

- Electron

### PostyBirb-UI

The user interface for the application that talks with Client-Server through
web-socket and https.

#### Primary Technologies Used

- React
- TipTap (Text editor)
- Mantine (UI Framework)

### PostyBirb-Cloud-Server

Used for functions that are impossible to implement without having a dedicated server (e.g. hosting images for Instagram uploads)
