# Remake

<a href="https://discord.gg/U3qrf49NMQ"><img src="https://img.shields.io/discord/883382868427014255?color=%23FEE75C&label=Discord&logo=discord&logoColor=white&style=for-the-badge" /></a>

English | [简体中文](./README-zh_CN.md)

## Environment

CI uses Node.js 26, pnpm 12.29.0 and Bun 1.4.5.

## Usage

### Dev

```bash
pnpm install --frozen-lockfile
pnpm build:data
pnpm dev
```

### Event workshop

Open `/events.html` on the local dev server, or enter `event edit 10268` in the game console to inspect a copy of your current life. Compare the chances of an event before and after an edit, then replay the same choices to find the first year that changes. The workshop saves overrides to `packages/data/event-edits.json` and leaves the spreadsheets intact. Player builds include the saved rules and omit the editor.

See the [workshop guide](apps/web/editor/README.md) and [design examples](docs/system/README.md) in Chinese. Run `pnpm run check` to rebuild the data, check types and run the regression tests.
