# Contributing

Thanks for improving AE MCP.

## Development

- Node.js 18+.
- No npm dependencies; do not add a package manager install step unless it is
  genuinely required.
- Run the protocol test before opening a PR:

```powershell
node test\e2e.mjs
```

The real-AE tests were used during development but are intentionally not part of
the public repository because they require a local After Effects installation.

## Pull Requests

- Keep changes focused and describe the user-visible behavior.
- Add or update tool descriptions and `README.md` when adding a tool.
- If you add an AE object family, update `src/api-catalog.mjs` and regenerate
  `docs/API覆盖清单.md`:

```powershell
node scripts\gen-coverage.mjs
```

- Do not commit logs, previews, `config.json`, `.aep` files, tokens, or personal
  paths.

## License

By contributing, you agree that your contributions are licensed under the MIT
License.
