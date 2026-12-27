# Auto review as default permission

## What it does

Adds **Auto review (experimental)** to the **Settings → General → Default session permission** dropdown. After choosing it and confirming the risk notice, sessions created afterwards start with Auto review. Existing sessions are unchanged.

Auto review is only offered while its integration is active. Choosing Full access or Auto review always shows a risk confirmation first.

## Behavior

- The default is persisted as a small preference beside this plugin; ordinary presets still use the native settings write path.
- Switching back to an ordinary preset clears the Auto preference.
- If the Auto integration is removed, the effective default falls back safely to the native preset without erasing the saved preference.

## Implementation

A small runtime wrapper around the native `permissionPresets.defaultSettings` resolution point; no application installation files are modified. The settings row uses the public slots API and shadows the native row with the same id at a higher priority. Its menu, icon, selector, and risk dialog reuse the native UI primitives. The Auto preference is stored in `plugin-data/auto-default-permission.json` under the DSH home directory.
