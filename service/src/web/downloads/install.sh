#!/bin/sh
# Installs n-dexed on macOS and Linux: downloads the latest version for this
# computer, unpacks it, puts the program in ~/.local/bin and adds that folder
# to your PATH. The download page and the account page show the command that
# runs it, with a code that lets this computer download n-dexed for an hour:
#
#   curl -fsSL https://<n-dexed cloud>/install.sh | sh -s -- <code>
#
# Then "n-dexed install" sets up the rest: the model, the certificates, the
# router, and enrolling the machine. On Windows, download the installer from
# the download page instead.
#
# From the environment, when set:
#   N_DEXED_BIN_DIR          the folder to put the program in. Default: the
#                            one "n-dexed install" put it in, or ~/.local/bin
#   N_DEXED_NO_MODIFY_PATH   1 leaves the shell's startup files alone
#   N_DEXED_URL              the n-dexed cloud to download from
#
# It all happens in main, called on the last line, so a download of this
# script that was cut short runs nothing.

set -u

# The n-dexed cloud this script comes from: the server fills it in.
default_url='@N_DEXED_URL@'

say() {
  printf '%s\n' "$*"
}

fail() {
  printf 'n-dexed: %s\n' "$*" >&2
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || fail "this needs $1. Install it, then run the command again."
}

# A header of the download's responses, by its name in lower case.
header() {
  tr -d '\r' <"$tmp/headers" | awk -v name="$1" '{
    i = index($0, ":")
    if (i > 0 && tolower(substr($0, 1, i - 1)) == name) { v = substr($0, i + 1); sub(/^[ \t]+/, "", v) }
  } END { print v }'
}

# The SHA-256 of a file, or nothing where there is no tool for it.
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  fi
}

main() {
  base=${N_DEXED_URL:-$default_url}
  base=${base%/}
  page=$base/downloads
  code=${1:-}
  case $code in
    '') fail "this needs the download code that comes with the command. Copy the command from $page." ;;
    *[!0-9A-Za-z._-]*) fail "\"$code\" is not a download code. Copy the command from $page." ;;
  esac

  case $(uname -s) in
    Darwin) os=darwin ;;
    Linux) os=linux ;;
    *) fail "this script installs n-dexed on macOS and Linux. On Windows, download the installer from $page." ;;
  esac
  case $(uname -m) in
    x86_64 | amd64) arch=amd64 ;;
    arm64 | aarch64) arch=arm64 ;;
    *) fail "there is no n-dexed for $(uname -m) processors." ;;
  esac
  # Under Rosetta, a Mac with Apple Silicon says it has an Intel processor.
  if [ "$os" = darwin ] && [ "$arch" = amd64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null)" = 1 ]; then
    arch=arm64
  fi
  case $os-$arch in
    darwin-arm64) label='macOS (Apple Silicon)' ;;
    darwin-amd64) label='macOS (Intel)' ;;
    linux-amd64) label='Linux (x86-64)' ;;
    *) label='Linux (ARM64)' ;;
  esac

  need curl
  tmp=$(mktemp -d 2>/dev/null || mktemp -d -t n-dexed) || fail "could not make a temporary folder."
  trap 'rm -rf "$tmp"' EXIT
  trap 'exit 130' HUP INT TERM

  say "Downloading the latest n-dexed for $label..."
  progress=--silent
  if [ -t 2 ]; then progress=--progress-bar; fi
  status=$(curl "$progress" --show-error --location --retry 2 --dump-header "$tmp/headers" --output "$tmp/download" \
    --write-out '%{http_code}' "$base/v1/downloads/file?platform=$os-$arch&code=$code") ||
    fail "could not download n-dexed from $base. Check the connection, then run the command again."
  case $status in
    200) ;;
    401) fail "the download code has run out, or was not copied whole. Copy the command again from $page: it comes with a new code." ;;
    404) fail "no n-dexed for $label has been published yet." ;;
    503) fail "downloads aren't available right now. Try again in a minute." ;;
    *) fail "the download failed (HTTP $status). Run the command again, or download n-dexed from $page." ;;
  esac

  name=$(header x-n-dexed-file)
  version=$(header x-n-dexed-version)
  sum=$(header x-n-dexed-sha256)
  case $name in
    n-dexed-*/*) fail "the download is not n-dexed. Run the command again, or download n-dexed from $page." ;;
    n-dexed-*) ;;
    *) fail "the download is not n-dexed. Run the command again, or download n-dexed from $page." ;;
  esac
  if [ -n "$sum" ]; then
    got=$(sha256 "$tmp/download")
    if [ -n "$got" ] && [ "$got" != "$sum" ]; then
      fail "the download is damaged: its SHA-256 is not the one published. Run the command again."
    fi
  fi

  mkdir "$tmp/unpacked" || fail "could not make a temporary folder."
  case $name in
    *.zip)
      need unzip
      unzip -q "$tmp/download" -d "$tmp/unpacked" || fail "could not unpack $name."
      program=$tmp/unpacked/${name%.zip}/n-dexed
      ;;
    *.tar.gz)
      need tar
      tar -xzf "$tmp/download" -C "$tmp/unpacked" || fail "could not unpack $name."
      program=$tmp/unpacked/${name%.tar.gz}/n-dexed
      ;;
    *) program=$tmp/download ;; # versions before the archives are the bare program
  esac
  [ -f "$program" ] || fail "$name does not hold the n-dexed program."

  dir=${N_DEXED_BIN_DIR:-}
  if [ -z "$dir" ]; then
    # Where "n-dexed install" put the program before, so that this updates it.
    old=$(sed -n 's/.*"binary": *"\([^"]*\)".*/\1/p' "$HOME/.n-dexed/install.json" 2>/dev/null | head -n 1)
    case $old in
      /*/n-dexed) dir=${old%/n-dexed} ;;
      *) dir=$HOME/.local/bin ;;
    esac
  fi
  case $dir in
    /*) ;;
    *) dir=$PWD/$dir ;;
  esac
  dir=${dir%/}
  target=$dir/n-dexed
  # A new file moved into place: an n-dexed that is running keeps its own.
  new=$dir/.n-dexed.new
  if ! { mkdir -p "$dir" && cp "$program" "$new" && chmod 755 "$new" && mv -f "$new" "$target"; }; then
    rm -f "$new"
    fail "could not put n-dexed in $dir. Set N_DEXED_BIN_DIR to a folder of yours to put it there instead."
  fi

  # On the PATH of new terminals, through the shell's startup file, as "n-dexed install" does it.
  shown=$dir
  case $dir in "$HOME"/*) shown='$HOME'${dir#"$HOME"} ;; esac
  rc=
  added=no
  case :${PATH:-}: in
    *:"$dir":*) on_path=yes ;;
    *) on_path=no ;;
  esac
  if [ "$on_path" = no ] && [ "${N_DEXED_NO_MODIFY_PATH:-}" != 1 ]; then
    shell=${SHELL:-}
    case ${shell##*/} in
      zsh)
        rc=${ZDOTDIR:-$HOME}/.zshrc
        line="export PATH=\"$shown:\$PATH\""
        ;;
      bash)
        rc=$HOME/.bashrc
        if [ "$os" = darwin ]; then rc=$HOME/.bash_profile; fi
        line="export PATH=\"$shown:\$PATH\""
        ;;
      fish)
        rc=$HOME/.config/fish/config.fish
        line="fish_add_path $shown"
        ;;
    esac
    if [ -n "$rc" ] && ! { [ -f "$rc" ] && grep -qF "$shown" "$rc"; }; then
      if mkdir -p "${rc%/*}" && printf '\n%s  # added by n-dexed install\n' "$line" >>"$rc"; then
        added=yes
      else
        rc=
      fi
    fi
  fi

  say ""
  say "n-dexed${version:+ $version} is installed: $target"
  run=$target
  if [ "$on_path" = yes ]; then
    run=n-dexed
  elif [ "$added" = yes ]; then
    say "Added $dir to your PATH in $rc. Open a new terminal to run n-dexed by name."
  elif [ -n "$rc" ]; then
    say "$rc puts $dir on your PATH. Open a new terminal to run n-dexed by name."
  else
    say "$dir is not on your PATH. Add it in your shell's startup file to run n-dexed by name."
  fi
  say ""
  say "Next, set it up: the model, the certificates, the router, and enrolling this machine."
  say "  $run install"
}

main "$@"
