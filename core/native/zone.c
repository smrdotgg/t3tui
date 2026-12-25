// What the time zone of Windows is called, which Blood does not tell. zone.blood calls it.
#include <stdint.h>
#include <windows.h>

/**
 * Puts the IANA name of this computer's time zone in `to`, and returns its length: 0 where Windows
 * is older than its own copy of ICU, from 2019.
 */
uint32_t t3core_zone(uint8_t *to, size_t size) {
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
