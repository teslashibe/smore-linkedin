#!/bin/sh
set -eu
src=$(CDPATH='' cd -P "$(dirname "$0")/gui" && pwd)
id=$(sed -n 's/^id = "\(smore-[a-z0-9-]*\)"$/\1/p' "$src/plugin.toml")
if [ "$id" != smore-linkedin ] || [ ! -f "$src/init.ts" ]; then
  printf 'Expected the smore-linkedin plugin in %s\n' "$src" >&2
  exit 1
fi
dir=${OPENCODE_CONFIG_DIR:-"$HOME/.config/opencode"}/plugins
dest=$dir/$id
skills=${OPENCODE_CONFIG_DIR:-"$HOME/.config/opencode"}/skills
skill=$skills/smore-linkedin-leads
bundle=$src/skills/smore-linkedin-leads
ourskill() {
  [ -L "$skill" ] && [ "$(readlink "$skill")" = "$bundle" ]
}
owned() {
  [ -L "$dest" ] && [ "$(readlink "$dest")" = "$src" ]
}
case "$#:${1-install}" in
  0:install|1:install)
    if ! owned && { [ -e "$dest" ] || [ -L "$dest" ]; }; then
      printf 'Another plugin exists at %s\n' "$dest" >&2
      exit 1
    fi
    if ! ourskill && { [ -e "$skill" ] || [ -L "$skill" ]; }; then
      printf 'Another skill exists at %s\n' "$skill" >&2
      exit 1
    fi
    test -f "$bundle/SKILL.md"
    test -f "$bundle/leads.py"
    mkdir -p "$dir" "$skills"
    ourskill || ln -s "$bundle" "$skill"
    owned || ln -s "$src" "$dest"
    ;;
  1:--uninstall)
    owned || exit 1
    if ourskill; then unlink "$skill"; fi
    unlink "$dest"
    ;;
  *) printf 'Usage: sh install.sh [--uninstall]\n' >&2; exit 2 ;;
esac
