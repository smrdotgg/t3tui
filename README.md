# t3tui

A terminal client for [T3 Code](https://github.com/pingdotgg/t3code). It runs on your machine and talks to a T3 Code server anywhere: the same laptop, a dev box over SSH, or an address on your tailnet.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/approve-light.svg">
  <img alt="A thread in t3tui, with the agent asking to run a command" src="docs/approve.svg">
</picture>

## Install

macOS 14 or newer, and Linux:

```sh
curl -fsSL https://github.com/smrdotgg/t3tui/releases/latest/download/install.sh | sh && ~/.local/bin/t3tui
```

Windows, in PowerShell:

```powershell
irm https://github.com/smrdotgg/t3tui/releases/latest/download/install.ps1 | iex; t3tui
```

It is one file, with nothing else to install: about 8 MB, or 90 MB on Windows, where it carries Node. `t3tui update` gets the newest version. The scripts check the download against the release's checksums, install to `~/.local/bin` or `%LOCALAPPDATA%\Programs\t3tui`, and add that folder to your PATH. [install.sh](install.sh) and [install.ps1](install.ps1) list the settings that change this.

## Connect

**Over SSH.** If you can `ssh` to the machine, this is all it takes:

```sh
t3tui ssh you@server
```

It finds the running T3 Code server, pairs with it, and keeps an SSH tunnel open while you use it. The server can stay bound to `127.0.0.1`. SSH has to connect without asking for a password, so use a key or an agent.

**With a pairing link.** Run `t3 pair` on the server, or create a link in T3 Code's connection settings, then:

```sh
t3tui 'https://server.example/pair#token=…'
```

Keep the quotes, because `#` means something to your shell. A `localhost` link from another machine also works, through SSH: `t3tui '<link>' --ssh you@server`.

After that, `t3tui` opens the server you used last. `t3tui servers` lists them all.

Tokens are saved in `~/.config/t3tui/config.json` (`%APPDATA%\t3tui` on Windows), readable only by you. T3 Code's tokens last 30 days; after that, pair again. `t3tui forget <server>` removes one from this machine, and T3 Code's connection settings revoke it.

## Use

Type and press enter. Everything else is in the palette, on `ctrl+k`.

| Key | |
| --- | --- |
| `ctrl+k` | Threads, commands, and settings |
| `ctrl+n` | New thread. Again to change the project, or add one |
| `alt+↑` `alt+↓` | Previous and next thread |
| `enter` | Send, or steer the agent while it works |
| `tab` | Queue the message while the agent works |
| `esc` `esc` | Stop the agent |
| `ctrl+v` | Paste an image or a file. `alt+v` where the terminal keeps `ctrl+v` |
| `shift` and arrows | Select in the message. `ctrl+c` copies, `ctrl+x` cuts |
| `shift+tab` | Plan mode |
| `ctrl+l` `alt+e` `alt+p` | Model, reasoning, permissions |
| `ctrl+g` | What changed, as a diff |
| `ctrl+o` | Show the details of tool calls |
| `ctrl+s` | Settle the thread |
| `ctrl+b` | Sidebar |
| `ctrl+c` `ctrl+c` | Quit |

`@` mentions a file, `/` lists commands, and `$` lists skills. `?` in an empty message shows every key. The mouse works too: drag in the message to select, or double-click a word. Everywhere else, hold shift to select text the terminal's way, or start with `--no-mouse`.

Threads the agent is working in fold away under Working at the bottom of the sidebar, as in T3 Code. Click it, or press enter on it, to keep it open.

To add a project, pick `Add project…` from the palette. It opens the server's folders where your other projects are: type to narrow them, press enter to go into one, and enter again to add it. `←` goes up. A pasted path works, and so does the name of a folder that is still to be made.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/browse-light.svg">
  <img alt="The server's folders, narrowed to those that match what was typed" src="docs/browse.svg">
</picture>

Approvals and the agent's questions appear above the message box and are answered from the keyboard. The agent keeps working on the server when you quit or lose the connection, and t3tui reconnects by itself.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/palette-light.svg">
  <img alt="The palette, listing threads and commands" src="docs/palette.svg">
</picture>

For scripts, `t3tui threads` prints each thread's title, project, and state, separated by tabs.

## Limits

- Images and files show as a line with their name. Pasting them needs t3tui to run on the machine whose clipboard you use, and on Linux `wl-clipboard` or `xclip`.
- T3 Connect relay links are not supported. Use SSH, a tailnet, or a direct address.
- Requests for secrets, sign-in links, and handoffs between machines have to be answered in the T3 Code app.
- It speaks T3 Code's orchestration protocol 2, and says so if the server is older or newer.

This is an independent project, not made by the T3 Code team.

## Develop

Built with [tui](https://tui-sdk.dev), and compiled to native code with [scriptc](https://github.com/vercel-labs/scriptc). On Windows it is packed with Node instead, by [scripts/sea.mjs](scripts/sea.mjs), which says why. Node 24 runs the source as it is.

```sh
npm install
npm run dev            # against your saved servers
npm test
npm run typecheck
npm run build          # a binary for this machine, in dist/
node scripts/smoke.mjs dist/t3tui
```

Pushing a tag such as `v0.1.0` builds every platform, installs and runs each one on its own system, and then publishes the release.
