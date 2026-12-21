# Spotify Lyrics Status for Unbound

An Unbound plugin that looks up synchronized lyrics from LRCLIB and updates the Discord profile **Custom Status** while Spotify is playing.

## Build

Requires Bun and the Unbound CLI:

```sh
bun install
bun run build
```

The build creates `dist/manifest.json` and `dist/index.js`. Install using the raw URL to the generated manifest:

`https://raw.githubusercontent.com/ArianaSara091/Unbound-Spotify-Lyrics/main/dist/manifest.json`

The generated `dist/` files must be committed to the repository before installing.

## Notes

- Uses the Spotify activity already visible to Discord.
- Looks up timed lyrics through LRCLIB.
- Writes the current line to the profile Custom Status (not Rich Presence).
- Discord Custom Status has a 128-character limit.
- Does not require a Spotify password, Discord token, or API key.
