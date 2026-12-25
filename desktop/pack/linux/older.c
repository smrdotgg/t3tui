/* Part of the Linux program, so that it also starts on a system that is older than the one it was made on.
 *
 * With a C library from 2.38 on, what calls these three asks for that version of it by name, and then
 * does not start at all on Ubuntu 22.04 or Debian 12. The new ones differ in how they report an error
 * and in reading "0b" numbers, and nothing here needs that. So they are answered by the old ones, which
 * every version has. */
#if defined(__x86_64__)
#define FIRST "GLIBC_2.2.5"
#elif defined(__aarch64__)
#define FIRST "GLIBC_2.17"
#else
#error "The first C library for this processor is not known here."
#endif

#define OWN __attribute__((visibility("hidden"), used))

double old_fmod(double, double);
float old_fmodf(float, float);
long old_strtol(const char *, char **, int);
__asm__(".symver old_fmod, fmod@" FIRST);
__asm__(".symver old_fmodf, fmodf@" FIRST);
__asm__(".symver old_strtol, strtol@" FIRST);

OWN double fmod(double a, double b) { return old_fmod(a, b); }
OWN float fmodf(float a, float b) { return old_fmodf(a, b); }
OWN long __isoc23_strtol(const char *text, char **end, int base) { return old_strtol(text, end, base); }
