# Changelog

## 1.1.0

- Added universal ExtendScript reflection bridge:
  `ae_api_call`, `ae_api_get`, `ae_api_set`, `ae_api_inspect`, `ae_api_catalog`.
- Added 14 high-level object tools: composition settings, layer options/track
  mattes, masks, cameras, lights, markers, expression controls, text animators,
  keyframe easing, layer splitting, effect presets, render queue, footage
  interpretation, project settings.
- Now 50 MCP tools total.
- Real After Effects 2026 (26.2.1) integration: 35 checks passed.
- Added API coverage report (`docs/API覆盖清单.md`) and CI protocol test.

## 1.0.0

- Initial release: 31 tools, file-mailbox bridge between the MCP server and the
  After Effects ScriptUI panel.
- Zero npm dependencies.
