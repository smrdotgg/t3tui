// What Blood's own console code does not tell of Windows: where the mouse is, what color is behind the
// text, and what the time zone is called. src/console.blood calls it.
#include <stdint.h>
#include <windows.h>
#include <tlhelp32.h>
#include <wchar.h>

/** Whether the process `owner` is one that t3tui was started from, up to the desktop itself. */
static int started_by(DWORD owner) {
  DWORD at = GetCurrentProcessId();
  HANDLE all = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (all == INVALID_HANDLE_VALUE) return 0;
  int found = 0;
  for (int depth = 0; depth < 32 && at != 0 && !found; depth++) {
    PROCESSENTRY32W one = { .dwSize = sizeof one };
    DWORD parent = 0;
    for (BOOL more = Process32FirstW(all, &one); more; more = Process32NextW(all, &one)) {
      if (one.th32ProcessID != at) continue;
      // The desktop starts terminals, and has windows of its own.
      if (_wcsicmp(one.szExeFile, L"explorer.exe") != 0) {
        found = at == owner;
        parent = one.th32ParentProcessID;
      }
      break;
    }
    at = parent;
  }
  CloseHandle(all);
  return found;
}

/** The window t3tui runs in while that is in front, or NULL. */
static HWND own_window(void) {
  static HWND known;
  static int ours;
  HWND front = GetForegroundWindow();
  if (front != known) {
    DWORD owner = 0;
    GetWindowThreadProcessId(front, &owner);
    known = front;
    ours = front != NULL && (front == GetConsoleWindow() || started_by(owner));
  }
  return ours ? front : NULL;
}

/** Whether a place on the screen shows `window`, and not another one over it. */
static int shows(HWND window, POINT at) {
  return GetAncestor(WindowFromPoint(at), GA_ROOT) == window;
}

/**
 * Where the mouse is in the window t3tui runs in, while that is in front: its x, and its y above 16
 * bits, both from 1. 0 when it is anywhere else.
 */
uint32_t t3tui_console_pointer(void) {
  HWND window = own_window();
  POINT at;
  RECT inside;
  if (window == NULL || !GetCursorPos(&at) || !shows(window, at)) return 0;
  if (!ScreenToClient(window, &at) || !GetClientRect(window, &inside) || !PtInRect(&inside, at)) return 0;
  return (uint32_t)(at.x + 1) | (uint32_t)(at.y + 1) << 16;
}

/** Has Windows count in the screen's own pixels on this thread, where it can. Returns what it did before. */
static void *real_pixels(void *mode) {
  void *(WINAPI *set)(void *) = (void *(WINAPI *)(void *))(void *)GetProcAddress(GetModuleHandleW(L"user32.dll"), "SetThreadDpiAwarenessContext");
  return set == NULL || mode == NULL ? NULL : set(mode);
}

/** The color that most of three lines across `window` have, or CLR_INVALID where there is none. */
static COLORREF seen_in(HWND window) {
  enum { MOST = 8192 };
  static uint32_t line[3 * MOST];
  RECT inside;
  int wide = GetClientRect(window, &inside) ? (inside.right < MOST ? (int)inside.right : MOST) : 0;
  if (wide < 64 || inside.bottom < 64) return CLR_INVALID;
  BITMAPINFO about = { .bmiHeader = { .biSize = sizeof(BITMAPINFOHEADER), .biWidth = wide, .biHeight = -3, .biPlanes = 1, .biBitCount = 32, .biCompression = BI_RGB } };
  HDC screen = GetDC(NULL), copy = CreateCompatibleDC(screen);
  HBITMAP image = CreateCompatibleBitmap(screen, wide, 3);
  HGDIOBJ before = SelectObject(copy, image);
  int whole = 1;
  for (int part = 0; part < 3; part++) {
    POINT from = { 0, inside.bottom * (part + 1) / 4 };
    ClientToScreen(window, &from);
    POINT middle = { from.x + wide / 2, from.y };
    whole = whole && shows(window, middle) && BitBlt(copy, 0, part, wide, 1, screen, from.x, from.y, SRCCOPY);
  }
  SelectObject(copy, before);
  whole = whole && GetDIBits(copy, image, 0, 3, line, &about, DIB_RGB_COLORS) == 3;
  DeleteObject(image);
  DeleteDC(copy);
  ReleaseDC(NULL, screen);
  if (!whole) return CLR_INVALID;
  // The only one that can have more than half, and then whether it does.
  uint32_t most = 0;
  int count = 0, all = wide * 3;
  for (int at = 0; at < all; at++) {
    uint32_t color = line[at] & 0xFFFFFF;
    if (count == 0) most = color;
    count += color == most ? 1 : -1;
  }
  count = 0;
  for (int at = 0; at < all; at++) count += (line[at] & 0xFFFFFF) == most;
  return count * 2 > all ? RGB(most >> 16, most >> 8 & 255, most & 255) : CLR_INVALID;
}

/**
 * The background of the terminal, as 1 << 24 and its red, green and blue, for one that does not say.
 * The console's own window has it in a table. Of any other it is what shows on the screen, while that
 * window is in front. 0 when there is no telling.
 */
uint32_t t3tui_console_background(void) {
  WCHAR kind[32];
  HWND console = GetConsoleWindow();
  COLORREF color = CLR_INVALID;
  if (console != NULL && IsWindowVisible(console) && GetClassNameW(console, kind, 32) && wcscmp(kind, L"ConsoleWindowClass") == 0) {
    CONSOLE_SCREEN_BUFFER_INFOEX about = { .cbSize = sizeof about };
    if (GetConsoleScreenBufferInfoEx(GetStdHandle(STD_OUTPUT_HANDLE), &about)) color = about.ColorTable[about.wAttributes >> 4 & 15];
  } else {
    // Each monitor by itself: -4 is DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2.
    void *before = real_pixels((void *)(intptr_t)-4);
    HWND window = own_window();
    if (window != NULL) color = seen_in(window);
    real_pixels(before);
  }
  if (color == CLR_INVALID) return 0;
  return 1u << 24 | (uint32_t)GetRValue(color) << 16 | (uint32_t)GetGValue(color) << 8 | GetBValue(color);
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
