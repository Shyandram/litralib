# Contributing to LitraLib

LitraLib is not accepting outside contributions at this time, so pull requests are turned off for this repository.

You are welcome to:

- **Use and fork it.** LitraLib is free software under GPL-3.0 (the Writer module under `integrations/overleaf/` is AGPL-3.0). Forks must keep those licenses.
- **Report a bug** by opening an issue. Please include what you did, what you expected and what happened. For security problems, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## How this repository is updated

LitraLib is developed in a private repository. This public repository is refreshed from it at each release. Every sync is one commit named `Sync from private: library <commit>, Writer <commit>` and tagged `sync-…`, so expect large commits, not a fine-grained history.

## Layout

| Path | What it is |
| --- | --- |
| `web/` | The LitraLib web workspace: library, reader, research canvas, optional Pi assistance |
| `reader/` | Built-in and standalone PDF reader |
| `browser-extension/` | Capture extension |
| `integrations/overleaf/` | LitraLib Writer, a native module for Overleaf Community Edition (AGPL-3.0, see its `LICENSE`) |
| `desktop/` | Electron prototype that runs the web library locally |

## Tests

```sh
npm --prefix web install --ignore-scripts && npm --prefix web test
npm --prefix reader test
node --test integrations/overleaf/tests/*.test.mjs
```

## Licenses

LitraLib is derived from [Paperlib](https://github.com/Future-Scholars/paperlib) and is distributed under GPL-3.0 (`LICENSE`). The Writer module under `integrations/overleaf/` is AGPL-3.0, like Overleaf itself. Vendored Lattice code keeps its Apache-2.0 `LICENSE` and `NOTICE` files.
