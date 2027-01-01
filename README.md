# 知筑

**简体中文** ｜ [日本語](README.ja.md) ｜ [English](README.en.md)

给公司内部用的 AI 助手：把公司资料和业务数据接到大模型上，员工用平常的话提问，按权限查资料、查数据；AI 要改数据，得先有人批准。

![知筑的数据表页面（虚构数据）](docs/screenshot.png)

## 先在网页里试试

**[打开试用版](https://app.zhizhuai.top:8715/try?lang=zh)**：不用注册，也不用安装。里面的公司和数据都是虚构的，每个人用自己的一份，AI 每人每天 5 次。请不要填写真实的公司名和个人信息。

试用版是另外做的，功能和内容比这个仓库多。介绍和设备要求见[这一页](https://try.zhizhuai.top/products/zh/zhizhu.html)。

## 下载就能用（Windows）

1. 下载 **[zhizhu-windows.zip](https://github.com/zhufu0801-sudo/zhizhu-framework/releases/latest/download/zhizhu-windows.zip)**，右键点它，选「全部解压缩」。
2. 打开解压出来的文件夹，双击 `start.cmd`。不用另外装软件。
3. 浏览器会自动打开「首次使用向导」。先建第一个管理员账号，再在页面里接一个大模型（本地的或云端的，云端的要自己的 API key）。

第一次双击时，Windows 可能弹出蓝色的提示：点「更多信息」，再点「仍要运行」。公司电脑不让运行的，请找管电脑的人。不用了就关掉那个黑色的窗口。

旧版本在 [Releases](https://github.com/zhufu0801-sudo/zhizhu-framework/releases)。那里的 Source code 是给写程序的人看的，只想用的话不用下。

**Mac、Linux，或想从源代码启动**：看下面的「从源代码启动」。

## 有什么用

- **找资料不用到处问人**：员工用平常的话提问，回答来自公司自己的规程、手册，并附上出处，方便核对。
- **查业务数据不用开好几个系统**：订单、库存、部品表、ERP 里的数据，在一个地方就能查到。
- **AI 不会乱改数据**：AI 要新增或修改数据，先提交申请，由人批准后才写入，并留下记录。
- **每个人只看到自己该看的**：资料和数据表按角色设权限，提问时同样生效。
- **重复的事自动做**：例如新订单自动送审批、交期快到时发通知，不用写代码。

**给谁用**：想用 AI、又担心资料外流和误操作的公司。模型可以选本地的，也可以选云端的。

## 里面有什么、没有什么

这个仓库是框架，装好以后是空的。不含任何公司的资料、业务数据、示例数据包、行业扩展包、服务器配置和密钥。

## 从源代码启动

需要 [Node.js](https://nodejs.org/) 24 以上，不用另装数据库（数据存在 SQLite 里）。

```text
git clone https://github.com/zhufu0801-sudo/zhizhu-framework
cd zhizhu-framework
npm ci
npm start
```

打开 http://127.0.0.1:4321/setup ，注册第一位管理员，再在页面里配置模型。模型的 API key 在页面里填写，由服务端加密保存，不写进代码。其他设置见 `.env.example`；`.env`、`data/`、`packs/` 都不会提交。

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

## 测试

```text
npm run check
npm test
```

## 扩展

- 写插件：[插件开发指南](docs/PLUGIN-DEVELOPMENT.md)
- 装行业扩展包：放进 `packs/`，见 [扩展包热插拔](docs/HOT-PLUG.md)

## 出了问题

先在 [Issues](https://github.com/zhufu0801-sudo/zhizhu-framework/issues?q=is%3Aissue) 里搜一下有没有一样的；没有就新建一条，按里面的格子写：发生了什么、怎么做会出现、用的什么电脑。请不要写客户名、电话和密钥。

## 常见问题

### 和直接用 ChatGPT 这类聊天 AI 有什么不同？

知筑装在公司自己的电脑或服务器上，回答来自公司自己的资料和业务数据，并附上出处；每个人只问得到自己有权看的内容；AI 要改数据，得先由人批准。

### 公司的资料会传到外面吗？

接本地模型时，提问和资料都留在自己的机器上。接云端模型时，问题和用来回答的那部分资料会发给你选的服务商；可以先经过 [AI 隐私盾](https://github.com/zhufu0801-sudo/ai-privacy-shield-framework) 把敏感内容换成代号，但不能保证一个都不漏。

### 能接哪些大模型？

本地的 Ollama，以及提供 OpenAI 兼容接口（Chat Completions 或 Responses）的云端服务，例如 DeepSeek。要让 AI 查业务数据，模型得支持工具调用。

### 资料文件夹能读哪些文件？

txt、md、csv、json、pdf、docx、xlsx，打开选项后还能读 png、jpg。PowerPoint 文件现在读不了。

### 收费吗？能商用吗？

免费，可以商用，许可证是 GPL-3.0：把修改版发给别人时，要同样公开源代码。云端模型的费用由服务商另收。

## 许可证

[GPL-3.0](LICENSE)。可以使用、修改和商用；把修改版发给别人时，要同样按 GPL-3.0 公开源代码。

第三方组件按各自的许可证：依赖见 `package-lock.json`，ZXing（Apache-2.0）见 `plugins/erp/LICENSE-zxing.txt`。
