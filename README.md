# 知筑 · 框架版

给公司内部用的 AI 助手平台：把公司资料和业务系统接到大模型上，员工提问时按权限查资料、查数据，写操作要先审批。单个 Node.js 进程加 SQLite，不需要另装数据库。

这个仓库只有框架代码。不含任何公司的资料、业务数据、示例数据包、行业扩展包、服务器配置和密钥。

## 结构

| 目录 | 内容 |
| --- | --- |
| `server.mjs`、`modules/application.mjs` | 启动、组装各模块、路由 |
| `modules/core`、`modules/storage` | HTTP、静态文件、数据库、密钥加密、备份 |
| `modules/identity`、`modules/governance`、`modules/approvals`、`modules/security` | 账号、角色权限、发布管理、写操作审批、审计账本 |
| `modules/knowledge`、`modules/rag`、`modules/wiki` | 资料导入、切片检索、带引用的回答、Wiki |
| `modules/models`、`modules/agent` | 模型接入（本地或云端）、工具调用 |
| `modules/plugins`、`plugins/` | 插件机制和内置插件（数据表、进销存、ERP 连接、聊天软件等） |
| `modules/shield` | 可选：云端请求先经过 AI 隐私盾网关 |
| `public/` | 页面（中文、日文、英文） |
| `examples/plugin-template` | 插件模板 |
| `docs/` | 各功能的说明 |
| `test/` | 自动测试，全部用临时数据库和虚构内容 |

## 启动

需要 Node.js 24 以上。

```text
npm ci
npm start
```

打开 http://127.0.0.1:4321 ，注册第一位管理员，再在页面里配置模型。模型的 API key 在页面里填写，由服务端加密保存，不写进代码。其他设置见 `.env.example`；`.env`、`data/`、`packs/` 都不会提交。

## 测试

```text
npm run check
npm test
```

## 扩展

- 写插件：[插件开发指南](docs/PLUGIN-DEVELOPMENT.md)
- 装行业扩展包：放进 `packs/`，见 [扩展包热插拔](docs/HOT-PLUG.md)

## 许可证

[GPL-3.0](LICENSE)。可以使用、修改和商用；把修改版发给别人时，要同样按 GPL-3.0 公开源代码。

第三方组件按各自的许可证：依赖见 `package-lock.json`，ZXing（Apache-2.0）见 `plugins/erp/LICENSE-zxing.txt`。
