#!/usr/bin/env bash
# Bloxsmith updater for the Docker install (macOS, double-click).
#
# The Docker image no longer receives updates. New releases are not published
# as an image, so `docker compose pull` would only fetch the same old version.
# This script says so and changes nothing. Move to the installer script, which
# keeps itself up to date.
cat <<'MSG'
The Bloxsmith Docker image no longer receives updates.
Pulling it again would only get the same old version, so nothing was changed.

To keep getting updates, install Bloxsmith with the installer script:
  https://github.com/holland-built/bloxsmith#quick-start

Your keys can come with you: see "Moving from Docker or Homebrew" in the README.
MSG
exit 1
