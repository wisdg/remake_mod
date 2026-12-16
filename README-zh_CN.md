# 人生重开模拟器

<a href="https://discord.gg/U3qrf49NMQ"><img src="https://img.shields.io/discord/883382868427014255?color=%23FEE75C&label=Discord&logo=discord&logoColor=white&style=for-the-badge" /></a>

[English](./README.md) | 简体中文

## 开发环境

自动检查使用 Node.js 26、pnpm 12.29.0 和 Bun 1.4.5。

## 使用

### 开发

```bash
pnpm install --frozen-lockfile
pnpm build:data
pnpm dev
```

### 事件工坊

在本机开发服务器打开[事件工坊](http://localhost:5173/events.html)，端口以终端输出为准。也可在游戏控制台输入 `event edit 10268`，带入当前人生的副本。先选出一条希望改变的经历和一条希望保留的经历，再比较修改前后的机会、属性与成就。沿相同选择重走，可以定位最早发生变化的年份。

试试[用两份人生修改一条家庭规则](apps/web/editor/README.md)，或看[怎样判断一次事件修改是否达到了目的](docs/system/README.md)。保存会把改动写入 `packages/data/event-edits.json`，保留 Excel 源表。玩家版会载入已保存的规则，工坊只在本机开发时可用。

在仓库根目录执行 `pnpm run check`，可重建数据、检查类型并运行回归测试。
