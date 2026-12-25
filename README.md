# t3tui

A terminal client for [T3 Code](https://github.com/pingdotgg/t3code). It runs on your machine and talks to a T3 Code server anywhere: the same laptop, a dev box over SSH, or an address on your tailnet.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/aside-light.svg">
  <img alt="A thread in t3tui, with the threads at the left, and its branch, tasks, agents, side chats and terminals at the right" src="docs/aside.svg">
</picture>

Here too is [T3 Desk](#t3-desk), the same client as a desktop app.

## Install

macOS 14 or newer, and Linux:

```sh
curl -fsSL https://github.com/smrdotgg/t3tui/releases/latest/download/install.sh | sh && ~/.local/bin/t3tui
```

Windows, in PowerShell:

```powershell
irm https://github.com/smrdotgg/t3tui/releases/latest/download/install.ps1 | iex; t3tui
```

There is nothing else to install. t3tui itself is one file: 5 to 7 MB. The scripts check the download against the release's checksums, install to `~/.local/bin` or `%LOCALAPPDATA%\Programs\t3tui`, and add that folder to your PATH. [install.sh](install.sh) and [install.ps1](install.ps1) list the settings that change this.

**Updates.** While t3tui is open it asks GitHub once an hour for a newer version, and installs it without a word. `Restart to update` then shows in the bottom right corner. Click it, and the new version opens in the same place: the same thread, with everything you had written and attached. Each open t3tui downloads to a folder of its own, checks the download, and only then takes its turn to replace the installed one, if that is still older. So any number of them can be open, and one that crashes or loses its network leaves the installed one as it was. To update by hand, turn this off in `/settings` and run `t3tui update`.

`t3tui uninstall` removes it all: the program, the app, and what the installer added to your PATH. Your saved servers and settings stay, for if you come back; `t3tui uninstall --all` removes those too.

The installer also adds **T3TUI** to the Start menu, or on a desktop system to your applications. It opens t3tui in a window of its own, so there is no terminal to open first.

```sh
t3tui app            # add it again, such as after removing it
t3tui app desktop    # put an icon on the desktop too
t3tui app remove     # take it away, for good
```

The window is [Alacritty](https://alacritty.org) with T3TUI's name and icon: one program of about 6 MB that draws on the graphics card, with no tabs or menus. Everything Alacritty can be [told to do](https://alacritty.org/config-alacritty.html) goes in `window.toml` in the config folder, `~/.config/t3tui` or `%APPDATA%\t3tui`. A larger font, for example:

```toml
[font]
size = 14
```

- **Windows.** To pin it to the taskbar, right-click T3TUI in the Start menu, and not the open window. On a computer without OpenGL 3.3, such as some virtual machines, it opens in Windows Terminal, or in the console where that is missing.
- **macOS.** The app is in the Applications folder in your home folder.
- **Linux.** It opens in Alacritty if you have that, with your own settings, and otherwise in your desktop's terminal.
- **WSL.** Install t3tui on Windows itself to get the app.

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
| `ctrl+v` | Paste an image or a file, or drop files on the window. `alt+v` where the terminal keeps `ctrl+v` |
| `shift` and arrows | Select in the message you write. `ctrl+c` copies, `ctrl+x` cuts |
| `shift+tab` | Plan mode |
| `ctrl+l` `alt+e` `alt+p` | Model, reasoning, permissions |
| `ctrl+r` | The panel at the right, and again to hide it |
| `ctrl+t` | A terminal in the thread's folder, and back |
| `alt+o` | Open the folder in VS Code or another editor |
| `alt+s` | Usage: what it cost, and how much of each limit is left |
| `ctrl+g` | What changed, as a diff. `t` switches between the thread, the last turn, and uncommitted changes |
| `ctrl+o` | Show every tool call with its details, and fold them again |
| `ctrl+s` | Settle the thread |
| `ctrl+b` | Hide the sidebar, and show it |
| `ctrl+c` `ctrl+c` | Quit |

`@` mentions a file, `/` lists commands, and `$` lists skills. A message that begins with `!` is a shell command instead, such as `!git status`: it runs in a terminal in the thread's folder on the server, and `ctrl+t` brings you back. `?` in an empty message shows every key. The mouse works too.

**Select and copy.** Drag over any text, in the thread or in the message you are writing. Two clicks take a word, and three a line. A drag that begins in a message takes only messages, and passes over the tool calls between them. To copy what a tool wrote, open it and begin there. Two buttons come up above what you selected: `quote` puts it in your message, and `copy` copies it, as `ctrl+c` does, without the line breaks that only the window made. Below each message you sent are `copy`, `quote`, `fork`, and `reuse`, which puts it in the message box to change and send again. The right button has those for everything in the thread, and more: a command's output, a file's diff, a link's address, or a fork of the thread. To select the terminal's own way, hold shift, or start with `--no-mouse`.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/menu-light.svg">
  <img alt="Selected text in a sent message, and the menu of the right button beside it" src="docs/menu.svg">
</picture>

**Fork.** Right-click a message and choose fork, or type `/fork` to pick one from a list. From a reply of the agent, the new thread has everything up to the end of that turn. From a message of your own, it has everything before it, and the message waits in the box with its files, to change and send again. Nothing is sent until you do. The thread you forked stays as it is.

**Tool calls.** What the agent does between two messages folds into one line, such as `Ran 6 commands, changed 3 files`. Click it to see each call, and a call to see its output. While the agent works, the line says what it is doing now. To always see every call, turn folding off in the settings.

**Images.** Paste one with `ctrl+v`. Before its name are five boxes in colors taken from the image, as a small preview. Click the name to open the image, and `×` to take it off the message. Images in messages already sent open on a click too. WebP images show without the boxes.

**Files.** Drop files on the window to attach them to your message, one or many, of any kind: images up to 10 MB, and others up to 50 MB. A path you paste does the same when the file is on this computer. To have the path itself in the message, press `ctrl+z` right after. A dropped folder is written as its path.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/image-light.svg">
  <img alt="An image in a sent message: five boxes in its colors, and its name" src="docs/image.svg">
</picture>

**Descriptions.** Rest the mouse on a button for a moment, and a small balloon says what it does and which shortcut does the same.

**When the mouse does not work.** Some terminals keep it to themselves, and t3tui then says so in the corner. The usual reasons:

- **tmux** keeps it until you put `set -g mouse on` in `~/.tmux.conf`.
- **Windows 10** does not pass it on to most terminals, Alacritty among them. Windows Terminal and T3TUI's own window bring their own copy of the part that does.

**Colors.** What the mouse is on lights up in a shade of the terminal's own background, which t3tui asks the terminal for. Where Windows keeps that question from the terminal, as with Alacritty, t3tui looks at three lines of pixels across its own window instead, and keeps only their most common color.

**Settings.** `/settings`, or Settings in the palette, turns off what you do not want: updates by themselves, the buttons above selected text, the balloons, the notice about the mouse, folding, the sidebar, and the panel at the right.

Links open on a click, in messages and in terminals. A web address opens in your browser, one on the server's own `localhost` goes through SSH, and a file opens in your editor at its line.

### The sidebar

Click a thread to open it. Two clicks rename it right there: enter keeps the new name, and `esc` the old one. Drag a thread up or down to put it where you want it among the pinned, the working, or the other threads. With the keys, `tab` goes to the sidebar, `r` renames, and `shift+↑` and `shift+↓` move the thread. The order is kept on the server, so T3 Code's own apps show the pinned and the other threads the same way. A thread stays where you put it until something new happens in it, and then comes to the top.

Point at a thread for its two buttons: `✓` settles it, and `zz` snoozes it until a time you choose. The right button has the rest: pin, mark unread, rename, move to another project, archive, and a new thread in the same project. Drag the line beside the sidebar to change its width, which t3tui remembers. `«` at its top hides it, as `ctrl+b` does, and `»` brings it back.

At the bottom is how much is used of the limits of the current thread's provider. It takes turns between the 5-hour and the weekly limit, or shows the weekly one alone where there is no other.

**Move a thread to another project** with the right button, or with `/move` in the thread. A thread that was started without a project can go to one this way, and back. The conversation comes along, and the agent works in the new project's folder from then on. Files it made before stay in the old folder. It has to be done with its work first.

Threads the agent is working in fold away under Working at the bottom of the sidebar, as in T3 Code. Click it, or press enter on it, to keep it open. A thread that ended its turn but waits for its agents or a command stays there too, marked `○`. The terminal bell rings when a thread is done, has failed, or needs you, and not while it waits.

To add a project, pick `Add project…` from the palette. It opens the server's folders where your other projects are: type to narrow them, press enter to go into one, and enter again to add it. `←` goes up. A pasted path works. To make a folder, choose `New folder…` at the end of the list or press `alt+n`, and type its name: it is created on the server and added as a project.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/browse-light.svg">
  <img alt="The server's folders, narrowed to those that match what was typed" src="docs/browse.svg">
</picture>

### Around the thread

The panel at the right shows what T3 Code has in its top bar and side panel. It sits beside the thread in a window about 136 columns wide, or 102 with the sidebar hidden. `»` beside it hides it, and `«` brings it back. `ctrl+r` goes to the panel, and pressed again hides it. Drag the line beside it to change its width, which t3tui remembers: two clicks put it back, and at the edge of the window it hides. In a smaller window it opens over the thread until you click outside it, and the line above the thread says the most important of it. Every row can be clicked, or reached with the arrows: `enter` opens it, and `x` stops, closes, or chooses.

- **Editor.** Opens the thread's folder on your own computer, over SSH: VS Code, Cursor, VSCodium, Zed, and JetBrains' editors. VS Code and those like it need their Remote - SSH extension. Inside an SSH session there is no screen to open one on, so the link is copied for you to open.
- **Branch.** What is ahead and behind, uncommitted changes as a diff, commit, push, pull, pull requests, and switching branches. Leave the commit message empty and T3 Code writes it.
- **Tasks and agents.** The agent's list of tasks, and the agents that run and ran. Open one to read along, and `alt+u` goes back.
- **Background.** The commands and monitors that go on by themselves, and for how long. One that turns is what the agent waits for, `!` needs you, such as a sign-in, and the others were left running. Open one to go to where it was started, and `x` copies its command. T3 Code cannot stop just one of them.
- **Side chats.** Ask something about the thread without the thread hearing of it. `/side` starts one.
- **Terminals.** The same terminals as in T3 Code, so what you start here goes on there. They run on the server, and take full-screen programs, colors, and the mouse. The project's scripts are listed below them.
- **Servers, automations, and usage.** What listens on a port, opened in your browser and through SSH where it has to be. What is scheduled, and how much of the plan's limits is used.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/terminal-light.svg">
  <img alt="A terminal of the thread, running a development server" src="docs/terminal.svg">
</picture>

### Usage

`alt+s`, `/usage`, or Usage at the bottom of the sidebar shows what your agents used on the server's machine, as T3 Code's own usage page does: cost at API prices or tokens, over the last 24 hours to 90 days, by model and by agent. Point at a bar for that day's figures. The third view has the limits of each account, with a mark for where even use would be by now, and when a limit will run out at this pace. T3 Code asks once for each agent before it reads that agent's records.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/usage-light.svg">
  <img alt="Cost by day over 30 days, stacked by agent, with totals and a table of models" src="docs/usage.svg">
</picture>

Approvals and the agent's questions appear above the message box and are answered from the keyboard. The agent keeps working on the server when you quit or lose the connection, and t3tui reconnects by itself.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/approve-light.svg">
  <img alt="The agent asking to run a command" src="docs/approve.svg">
</picture>

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/palette-light.svg">
  <img alt="The palette, listing threads and commands" src="docs/palette.svg">
</picture>

For scripts, `t3tui threads` prints each thread's title, project, and state, separated by tabs.

## T3 Desk

The same client as an app for the desktop, for macOS, Linux, and Windows. It looks and works much like T3 Code's own app, and it is one program that draws its window on the graphics card, without a browser in it.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/desk-light.png">
  <img alt="T3 Desk: the threads at the left, a thread where the agent works, and its changes at the right" src="docs/desk.png">
</picture>

macOS 14 or newer, and Linux:

```sh
curl -fsSL https://github.com/smrdotgg/t3tui/releases/latest/download/install-desk.sh | sh
```

Windows, in PowerShell:

```powershell
irm https://github.com/smrdotgg/t3tui/releases/latest/download/install-desk.ps1 | iex
```

It comes to your applications or the Start menu, for you alone. Run the same line again to update it. To remove it, end the first with `| sh -s remove`, or put `$env:T3DESK_REMOVE = 1;` before the second. Linux needs the C library of Ubuntu 22.04 or newer, a driver for Vulkan, and what GNOME and KDE stand on themselves: HarfBuzz, FreeType, Fontconfig, xkbcommon, and the client libraries of Wayland and X.

Connect with `you@server`, for which it needs what [SSH](#connect) needs above, or with a pairing link. It shares its servers with t3tui, so one that you paired in either is in both.

It opens where you left it. What you wrote and did not send is kept with the tokens, readable only by you, and so are the files with it.

| Key | |
| --- | --- |
| `ctrl+k` | Threads, commands, and settings |
| `ctrl+n` | New thread |
| `ctrl+f` | Find in the thread. With `shift`, search all threads |
| `ctrl+d` | What changed |
| `ctrl+j` | The terminals |
| `ctrl+b` | Hide the sidebar, and show it. With `alt`, the panel at the right |
| `enter` | Send, or steer the agent while it works |
| `ctrl+enter` | Queue the message while the agent works |
| `esc` | Stop the agent, where nothing is written |
| `ctrl+=` `ctrl+-` | Larger and smaller |

On a Mac it is `⌘` instead of `ctrl`. The palette shows the other keys beside their commands, and every button names its own.

What it does not have yet:

- **Everywhere.** The file browser, the browser preview, terminals side by side, and a view for images: those open in your own app for them. It does not update itself.
- **Mouse.** The right button does nothing, as Blood's windows do not pass it on. What T3 Code has there is behind the `…` of a thread and below each message. For the same reason files can't be dropped on it: use the paper clip, or paste them.
- **Screen readers.** They can read the buttons and the threads on macOS and Windows, but not the fields you write in, and nothing on Linux.
- **Linux.** Under Wayland, input methods such as those for Chinese and Japanese do not work. Emoji have no color. Pasting images and files needs `wl-clipboard` or `xclip`. `ctrl+q` closes the window from a terminal too.
- **Windows.** Emoji have no color here either, and there are no notifications.
- **macOS.** The app is not signed with an account at Apple. The installer above does without, but if a browser downloaded the package, macOS refuses to open it.

## Limits

- Images and files show as a line with their name. Pasting them needs t3tui to run on the machine whose clipboard you use, and on Linux `wl-clipboard` or `xclip`.
- T3 Connect relay links are not supported. Use SSH, a tailnet, or a direct address.
- The browser preview, the file browser, and phone and simulator panes of T3 Code's side panel are not here.
- The usage view shows how many limit resets an account has, but spending one takes the T3 Code app.
- Requests for secrets, sign-in links, and handoffs between machines have to be answered in the T3 Code app.
- A server on `https` has to take TLS 1.3, and a certificate from an authority this computer trusts. Over SSH neither matters.
- It speaks T3 Code's orchestration protocol 2, and says so if the server is older or newer.

This is an independent project, not made by the T3 Code team.

## Develop

Written in [Blood](https://blood-lang.org), version 0.0.22, with no other library than the ones that come with it. Two short files in C, [tui/native/console.c](tui/native/console.c) and [core/native/zone.c](core/native/zone.c), ask Windows for the three things that Blood does not. [scripts/window.mjs](scripts/window.mjs) gathers what draws the app's window, and [its licenses](scripts/window-licenses.txt) come with it.

```sh
sh scripts/get-blood.sh ~/blood    # the compiler, for Linux and for Macs with Apple silicon
export PATH="$HOME/blood:$PATH"    # it needs Clang too
blood pkg fetch
blood check
blood test core tui
mkdir -p dist
blood build --dev tui/main.blood -o dist/t3tui    # in a minute, and slower than a release
npm ci --prefix scripts && node scripts/smoke.mjs dist/t3tui
```

There are three packages. [core](core) is a client of T3 Code without a screen: threads, messages, models, Git, terminals, settings, and the connection. [tui](tui) shows it in a terminal, and has what only a terminal app has: which key does what, the mouse, and what is drawn where. [desktop](desktop) is T3 Desk, on the same core. The core never uses anything of the two apps, which `sh scripts/core-alone.sh` checks.

Each is a state that knows no clock, network or screen. [core/client.blood](core/client.blood) takes what a person did and what the server said. It leaves what it wants done in one list, and what the app has to show in another. [tui/app.blood](tui/app.blood) and [desktop/gui.blood](desktop/gui.blood) do the same for keys and the mouse. [tui/stage.blood](tui/stage.blood) is the terminal, [desktop/win.blood](desktop/win.blood) the window, [core/net.blood](core/net.blood) the connection, and [core/worker.blood](core/worker.blood) all that takes time. So `sh scripts/replay.sh` can play whole sessions to t3tui, and compares each screen with what t3tui showed when it was written in TypeScript, up to version 0.7.21.

T3 Desk is drawn with `ui`, the package for windows that comes with Blood. On a Mac it builds with nothing more. On Linux, [a script](scripts/desk-setup.sh) installs the headers of the system's libraries, [wgpu-native](https://github.com/gfx-rs/wgpu-native), and [a wrapper for Clang](scripts/ui-cc.sh) that Blood needs until [#229](https://github.com/anomalyco/blood/issues/229) is fixed.

```sh
sh scripts/desk-setup.sh    # on Ubuntu 24.04 and Debian 13, or newer
export BLOOD_CC=/usr/lib/llvm-19/bin/clang-ui    # as it says at its end
blood test desktop
blood build --dev t3desk.main -o dist/t3desk
```

[A stand-in for a server](scripts/demo.mjs), with made-up threads and an agent that answers, says what link to open. It goes on until you stop it, so give it a terminal of its own:

```sh
node scripts/demo.mjs
T3DESK_FONTS=desktop/fonts dist/t3desk '<link>'    # in another one
```

All of its places and sizes are worked out before a frame is drawn, in the files that begin with `gui`, and the `_view` files only draw them. So its tests can press, drag and type in the whole app without a window.

Pushing a tag such as `v0.1.0` builds every platform, installs and runs each one on its own system, and then publishes the release. Blood makes LLVM's own language for all of them on Linux, and each system makes its program of that with Clang.
