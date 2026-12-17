#!/usr/bin/env bash
#
# Run npm in src/frontend. Git hooks run in a non-interactive shell, which never
# sources ~/.bashrc, so an nvm-managed Node is not on PATH when committing from
# an IDE or GUI. Load nvm only when npm is missing, using the version in .nvmrc.
# --no-use skips nvm's default alias, which may not resolve to an installed
# version and would make sourcing fail.

cd "$(dirname "$0")/../src/frontend" || exit 1

if ! command -v npm >/dev/null; then
  # shellcheck source=/dev/null
  . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" --no-use || exit 1
  nvm use >/dev/null || exit 1
fi

exec npm "$@"
