import { existsSync } from "node:fs"
import { join } from "node:path"

/** The settings t3tui's own window starts from. A window.toml in the config folder overrules them. */
export function windowDefaults(platform: string, font: string): string {
  const windows = platform === "win32"
  const lines = [
    "# Made by `t3tui app`, which writes it again after every update.",
    "[general]",
    "live_config_reload = true",
    "",
    "[window]",
    'title = "T3TUI"',
    "dimensions = { columns = 140, lines = 38 }",
    "padding = { x = 6, y = 6 }",
    "dynamic_padding = true",
    'decorations_theme_variant = "Dark"',
    ...(platform === "darwin" ? ['option_as_alt = "OnlyLeft"'] : []),
    "",
    "[scrolling]",
    "# t3tui scrolls by itself.",
    "history = 0",
    "",
    "[font]",
    `size = ${windows ? 11 : 13}`,
    ...(font === "" ? [] : [`normal = { family = ${JSON.stringify(font)} }`]),
    "",
    "[bell]",
    // Alacritty itself makes no sound. This is the one Windows Terminal has.
    windows
      ? 'command = { program = "powershell", args = ["-NoProfile", "-Command", "[Media.SystemSounds]::Hand.Play(); Start-Sleep 1"] }'
      : 'command = { program = "osascript", args = ["-e", "beep"] }',
    "",
    "[colors.primary]",
    'background = "#16171b"',
    'foreground = "#d9dbe1"',
    "",
  ]
  const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"]
  const normal = ["#1d1f24", "#f07178", "#a5d06a", "#ecbe6a", "#7aa7f7", "#d58be0", "#6fd0d6", "#d9dbe1"]
  const bright = ["#5d616c", "#ff8b92", "#b9e07f", "#ffd37f", "#96bbff", "#e6a3f0", "#8ae4ea", "#ffffff"]
  lines.push("[colors.normal]", ...names.map((name, index) => `${name} = "${normal[index] ?? ""}"`), "")
  lines.push("[colors.bright]", ...names.map((name, index) => `${name} = "${bright[index] ?? ""}"`), "")
  const bind = (key: string, mods: string, what: string) => {
    lines.push("[[keyboard.bindings]]", `key = "${key}"`, ...(mods === "" ? [] : [`mods = "${mods}"`]), what, "")
  }
  bind("F11", "", 'action = "ToggleFullscreen"')
  if (windows) {
    // It is full screen otherwise, and Windows drops the shift of shift+enter on the way.
    bind("Enter", "Alt", 'chars = "\\u001b\\r"')
    bind("Enter", "Shift", 'chars = "\\n"')
  }
  return lines.join("\n")
}

/** What the window is started with: later imports win, and one that is not there is skipped. */
export function windowLaunch(defaults: string, own: string, home: string, program: string): string {
  return [
    `# Made by \`t3tui app\`. Your own settings go in ${own}`,
    "# and are those of https://alacritty.org/config-alacritty.html",
    "[general]",
    `import = [${JSON.stringify(defaults)}, ${JSON.stringify(own)}]`,
    `working_directory = ${JSON.stringify(home)}`,
    "",
    "[env]",
    // Tells t3tui that the window closes with it.
    'T3TUI_WINDOW = "1"',
    'TERM = "xterm-256color"',
    "",
    "[terminal.shell]",
    `program = ${JSON.stringify(program)}`,
    "args = []",
    "",
  ].join("\n")
}

/** Windows 11 has Cascadia Mono, which draws more of what t3tui shows than Consolas. A font that is not there keeps the window shut. */
export function windowFont(): string {
  const fonts = join(process.env.SystemRoot ?? "C:\\Windows", "Fonts")
  return process.platform === "win32" && existsSync(join(fonts, "CascadiaMono.ttf")) ? "Cascadia Mono" : ""
}
