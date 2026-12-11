@echo off
REM Bloxsmith updater for the Docker install (Windows, double-click).
REM
REM The Docker image no longer receives updates. New releases are not published
REM as an image, so "docker compose pull" would only fetch the same old version.
REM This script says so and changes nothing. Move to the installer script, which
REM keeps itself up to date.
echo The Bloxsmith Docker image no longer receives updates.
echo Pulling it again would only get the same old version, so nothing was changed.
echo.
echo To keep getting updates, install Bloxsmith with the installer script:
echo   https://github.com/holland-built/bloxsmith#quick-start
echo.
echo Your keys can come with you: see "Moving from Docker or Homebrew" in the README.
pause
