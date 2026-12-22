// Reads the Windows console for the native build. scriptc's own reader waits for a character while
// the console holds only a key's release or a move of the mouse, never gets the arrow keys, and does
// not say when the window changed size: https://github.com/vercel-labs/scriptc/issues/5026
#include <stdint.h>
#include <windows.h>

static DWORD before_in, before_out;
static int raw;
static int resized;
static WCHAR high;

/** Has the console send every key, and the mouse, as a terminal would. Returns 0 without a console. */
int32_t t3tui_console_raw(uint8_t on) {
  HANDLE in = GetStdHandle(STD_INPUT_HANDLE), out = GetStdHandle(STD_OUTPUT_HANDLE);
  if (on && !raw) {
    if (!GetConsoleMode(in, &before_in) || !GetConsoleMode(out, &before_out)) return 0;
    if (!SetConsoleMode(in, ENABLE_WINDOW_INPUT | ENABLE_VIRTUAL_TERMINAL_INPUT)) return 0;
    SetConsoleMode(out, before_out | ENABLE_PROCESSED_OUTPUT | ENABLE_VIRTUAL_TERMINAL_PROCESSING);
    raw = 1;
  } else if (!on && raw) {
    SetConsoleMode(in, before_in);
    SetConsoleMode(out, before_out);
    raw = 0;
  }
  return 1;
}

/** Whether the window changed size since the last call. */
uint8_t t3tui_console_resized(void) {
  int was = resized;
  resized = 0;
  return was != 0;
}

static uint32_t put(uint8_t *to, uint32_t code) {
  if (code < 0x80) {
    to[0] = (uint8_t)code;
    return 1;
  }
  if (code < 0x800) {
    to[0] = (uint8_t)(0xC0 | code >> 6);
    to[1] = (uint8_t)(0x80 | (code & 63));
    return 2;
  }
  if (code < 0x10000) {
    to[0] = (uint8_t)(0xE0 | code >> 12);
    to[1] = (uint8_t)(0x80 | (code >> 6 & 63));
    to[2] = (uint8_t)(0x80 | (code & 63));
    return 3;
  }
  to[0] = (uint8_t)(0xF0 | code >> 18);
  to[1] = (uint8_t)(0x80 | (code >> 12 & 63));
  to[2] = (uint8_t)(0x80 | (code >> 6 & 63));
  to[3] = (uint8_t)(0x80 | (code & 63));
  return 4;
}

/** Puts what was typed in `to`, as UTF-8, without waiting. Returns its length: 0 when there is nothing. */
uint32_t t3tui_console_read(uint8_t *to, size_t size) {
  HANDLE in = GetStdHandle(STD_INPUT_HANDLE);
  INPUT_RECORD event;
  DWORD waiting = 0, count = 0;
  uint32_t used = 0;
  // One at a time, so that what does not fit stays with the console.
  while (used + 4 <= size && GetNumberOfConsoleInputEvents(in, &waiting) && waiting > 0) {
    if (!ReadConsoleInputW(in, &event, 1, &count) || count == 0) break;
    if (event.EventType == WINDOW_BUFFER_SIZE_EVENT) resized = 1;
    if (event.EventType != KEY_EVENT) continue;
    KEY_EVENT_RECORD *key = &event.Event.KeyEvent;
    WCHAR unit = key->uChar.UnicodeChar;
    // A character typed by its number arrives as alt is let go.
    if (unit == 0 || (!key->bKeyDown && key->wVirtualKeyCode != VK_MENU)) continue;
    if (unit >= 0xD800 && unit <= 0xDBFF) {
      high = unit;
      continue;
    }
    uint32_t code = unit;
    if (unit >= 0xDC00 && unit <= 0xDFFF) {
      if (high == 0) continue;
      code = 0x10000 + ((uint32_t)(high - 0xD800) << 10) + (unit - 0xDC00);
    }
    high = 0;
    int times = key->bKeyDown && key->wRepeatCount > 1 ? key->wRepeatCount : 1;
    for (; times > 0 && used + 4 <= size; times--) used += put(to + used, code);
  }
  return used;
}

/**
 * Puts the IANA name of this computer's time zone in `to`, and returns its length: 0 where Windows
 * is older than its own copy of ICU, from 2019.
 */
uint32_t t3tui_console_zone(uint8_t *to, size_t size) {
  WCHAR name[128];
  int status = 0;
  HMODULE icu = LoadLibraryExW(L"icu.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
  if (icu == NULL) return 0;
  int32_t (*zone)(WCHAR *, int32_t, int *) = (int32_t (*)(WCHAR *, int32_t, int *))(void *)GetProcAddress(icu, "ucal_getDefaultTimeZone");
  int32_t length = zone == NULL ? 0 : zone(name, 128, &status);
  // Below 0 is a warning, and above it an error.
  if (status > 0 || length <= 0 || length > 128 || (size_t)length > size) return 0;
  for (int32_t at = 0; at < length; at++) to[at] = (uint8_t)name[at];
  return (uint32_t)length;
}
