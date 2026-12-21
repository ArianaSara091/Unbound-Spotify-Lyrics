# Spotify Lyrics Status for Unbound

A third-party Unbound plugin that looks up synchronized lyrics from [LRCLIB](https://lrclib.net/) and displays the current line in a Discord activity while Spotify is playing.

## Features

- Reads the Spotify activity already visible to Discord.
- Looks up timed lyrics through LRCLIB (exact match, then search fallback).
- Matches lyric timestamps against the Spotify activity timestamps.
- Caches results in memory and aborts stale lookups when the track changes.
- Limits the displayed lyric line to Discord's 128-character text limit.
- Does not ask for a Spotify password, Discord token, or API key.

## Build

Requires Bun.

```sh
bun install
bun run build
```

## Install

This repository is not published to the Unbound Marketplace yet. Build it with the Unbound CLI, then install the generated addon through Unbound's supported addon installation flow.

## Important distinction

This version publishes the lyric line as a local Discord activity using Unbound's activity update action. It does **not** overwrite the account's profile Custom Status field. Spotify activity metadata and timestamp availability can vary by Discord build; if Discord does not expose a Spotify activity with usable timestamps, synchronized lyrics cannot be displayed.

## Credits

- LRCLIB for synchronized lyric data.
- Unbound SDK and documentation for the plugin lifecycle and activity integration.
