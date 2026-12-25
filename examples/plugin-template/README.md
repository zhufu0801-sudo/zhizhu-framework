# 插件模板

许可：Apache-2.0（SPDX-License-Identifier: Apache-2.0）。可以自由复制、修改，用作自己插件的起点。

用法：

1. 复制这个文件夹，文件夹名改成你的插件名（2–40 位小写字母、数字、单个连字符）。
2. 把 `plugin.json` 里的 `name` 改成同一个名字，改掉标题、说明、接口名和工具名，避免和别的插件重名。
3. 把 `public/index.html` 里脚本的路径 `/plugins/plugin-template/index.js` 改成你的插件名。
4. 检查：`node scripts/plugin-check.mjs <你的插件文件夹>`。
5. 安装：放进服务器上的插件目录，停止服务，执行 `node scripts/plugin-admin.mjs approve <插件名>`，再启动，在 `/plugins` 里为企业启用。

完整说明见 `docs/PLUGIN-DEVELOPMENT.md`，字段参考见 `docs/PLUGINS.md`。

这个模板没有演示的内容（文档里有写法）：数据来源（`provides` / `requires` 和 `ctx.slots`）、事件（`events` 和 `ctx.events.emit`）、密钥类设置项、数据结构升级（`schemaVersion` 和 `migrate`）、配置导出导入。
