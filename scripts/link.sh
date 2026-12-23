#!/bin/sh
# Makes the program from what scripts/emit.sh wrote, on Linux or macOS: sh scripts/link.sh <folder> <program>
set -eu
CC=${CC:-clang}
folder=$1
program=$2
manifest="$folder/MANIFEST.txt"
flags=$(sed -n 's/^cflags: //p' "$manifest")
target=$(sed -n 's/^target: //p' "$manifest")
case "$target" in
  # Blood asks for macOS 15, and what it uses of the system is in 14 too.
  *-apple-darwin) flags=$(printf %s "$flags" | sed 's/macosx[0-9.]*/macosx14.0/') ;;
esac
case "$target" in
  # An Intel Mac's object files cannot hold how far it is from one to a place in another, as Blood
  # has it in its tables. With this the linker makes a single one of them all.
  x86_64-apple-darwin) flags="$flags -flto=full" ;;
esac
objects=$(mktemp -d)
case "$target" in
  # Blood calls these by names that on an Intel Mac are still those of before 2007, which fill in
  # less than what it reads.
  x86_64-apple-darwin) perl -pi -e 's/\@(fstat|fstatat|lstat|stat)(?=\()/\@"$1\$INODE64"/g' "$folder"/*.ll ;;
esac
export CC flags folder objects
sed -n 's/^\([0-9]*-[^ ]*\.ll\) [0-9].*/\1/p' "$manifest" |
  xargs -P "$(getconf _NPROCESSORS_ONLN)" -I {} sh -c '$CC -c $flags "$folder/$1" -o "$objects/$1.o"' _ {}
case "$target" in
  *-apple-darwin)
    $CC $flags -Wl,-dead_strip -o "$program" "$objects"/*.o
    strip "$program"
    # A Mac runs nothing for arm64 that is not signed, and a signature ends where the program changes.
    codesign -f -s - "$program"
    ;;
  # With its own C library in it, it runs on every Linux.
  *) musl-gcc -static -Wl,--gc-sections -s -o "$program" "$objects"/*.o -lm ;;
esac
rm -r "$objects"
