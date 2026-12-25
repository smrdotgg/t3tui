// A hand for scripts/try-desk.sh on a Mac: it uses the window of a program as a person does.
//   clang -o hand scripts/mac-hand.c -framework ApplicationServices
//   hand <pid> where                 its place and size
//   hand <pid> click <x> <y>         in the window
//   hand <pid> drag <x> <y> <x> <y>  from one place in it to another
//   hand <pid> key <code> [cmd]      a key by its number: 36 is return, 40 is k, 53 is escape
//   hand <pid> type <text>
// What starts it has to be allowed to control the computer.
#include <ApplicationServices/ApplicationServices.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static CGRect window_of(int pid) {
  CGRect best = CGRectNull;
  CFArrayRef all = CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly, kCGNullWindowID);
  for (CFIndex i = 0; all && i < CFArrayGetCount(all); i++) {
    CFDictionaryRef each = CFArrayGetValueAtIndex(all, i);
    int owner = 0;
    CGRect at;
    CFNumberGetValue(CFDictionaryGetValue(each, kCGWindowOwnerPID), kCFNumberIntType, &owner);
    if (owner != pid || !CGRectMakeWithDictionaryRepresentation(CFDictionaryGetValue(each, kCGWindowBounds), &at)) continue;
    if (CGRectIsNull(best) || at.size.width * at.size.height > best.size.width * best.size.height) best = at;
  }
  if (all) CFRelease(all);
  return best;
}

static void post(CGEventRef event) {
  CGEventPost(kCGHIDEventTap, event);
  CFRelease(event);
  usleep(40000);
}

static void mouse(CGEventType type, CGPoint at) { post(CGEventCreateMouseEvent(NULL, type, at, kCGMouseButtonLeft)); }

int main(int count, char **args) {
  if (count < 3) return 2;
  CGRect window = window_of(atoi(args[1]));
  if (CGRectIsNull(window)) {
    fprintf(stderr, "That program has no window.\n");
    return 1;
  }
  const char *what = args[2];
  if (!strcmp(what, "where")) {
    printf("%.0f %.0f %.0f %.0f\n", window.origin.x, window.origin.y, window.size.width, window.size.height);
  } else if (!strcmp(what, "click") && count == 5) {
    CGPoint at = CGPointMake(window.origin.x + atof(args[3]), window.origin.y + atof(args[4]));
    mouse(kCGEventMouseMoved, at);
    mouse(kCGEventLeftMouseDown, at);
    mouse(kCGEventLeftMouseUp, at);
  } else if (!strcmp(what, "drag") && count == 7) {
    CGPoint from = CGPointMake(window.origin.x + atof(args[3]), window.origin.y + atof(args[4]));
    CGPoint to = CGPointMake(window.origin.x + atof(args[5]), window.origin.y + atof(args[6]));
    mouse(kCGEventMouseMoved, from);
    mouse(kCGEventLeftMouseDown, from);
    for (int step = 1; step <= 10; step++)
      mouse(kCGEventLeftMouseDragged, CGPointMake(from.x + (to.x - from.x) * step / 10, from.y + (to.y - from.y) * step / 10));
    mouse(kCGEventLeftMouseUp, to);
  } else if (!strcmp(what, "key") && count >= 4) {
    for (int down = 1; down >= 0; down--) {
      CGEventRef event = CGEventCreateKeyboardEvent(NULL, (CGKeyCode)atoi(args[3]), down);
      CGEventSetFlags(event, count > 4 ? kCGEventFlagMaskCommand : 0);
      post(event);
    }
  } else if (!strcmp(what, "type") && count == 4) {
    for (const char *each = args[3]; *each; each++) {
      UniChar letter = (unsigned char)*each;
      for (int down = 1; down >= 0; down--) {
        CGEventRef event = CGEventCreateKeyboardEvent(NULL, 0, down);
        CGEventSetFlags(event, 0);
        CGEventKeyboardSetUnicodeString(event, 1, &letter);
        post(event);
      }
    }
  } else {
    return 2;
  }
  return 0;
}
