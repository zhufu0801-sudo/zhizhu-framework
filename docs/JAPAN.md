# 日本的聊天软件和业务系统（0.33.0）

0.33.0 加了日本公司常用的 4 个聊天软件和 3 个业务系统，都是内置插件，默认不启用。

| 插件 | 做什么 | 需要公网地址吗 |
|---|---|---|
| LINE WORKS | 员工和机器人私聊或在群里提问；推送到个人或指定群 | 需要（回调） |
| Chatwork | 员工在私聊或群里用 TO 指定机器人账号提问；推送到私聊或指定群 | 需要（Webhook） |
| Slack | 员工私信应用或在频道里 @ 它；推送到私信或指定频道 | 不需要（Socket Mode） |
| Microsoft Teams | 员工和机器人私聊或在频道里 @ 它；推送到个人聊天，频道用工作流 Webhook | 需要（Bot Framework） |
| Google Chat（0.34.1 起） | 员工私信 Chat 应用或在空间里 @ 它（同一话题内回复）；推送到私信，空间用传入 Webhook | 需要（HTTP 端点） |
| freee 会計 | 助手只读查询交易（应收应付）、试算表、往来单位 | 不需要 |
| マネーフォワード クラウド会計 | 助手只读查询仕訳、试算表、勘定科目 | 不需要 |
| kintone | 助手只读查询指定应用的记录 | 不需要 |

聊天软件的通用规则和国内的一样（见 [CHANNELS.md](CHANNELS.md)）：员工先在知筑里生成绑定码，在聊天软件里发 `連携 绑定码`（也可以写 `绑定` 或 `bind`），之后按本人的权限回答；群里的回答默认关闭。

三个业务系统的工具都是只读的，默认只有管理员和编辑者能用，并标为“对外工具”。在“工具调用”页面给助手勾选后才会被调用；要让云端模型看到这些数据，还要在插件页面勾选“允许把本插件的数据发送给云端模型”。

## 一、聊天软件专用的公网地址（Cloudflare Tunnel）

LINE WORKS、Chatwork、Teams 是由对方的服务器来调用知筑，所以知筑需要一个对方能访问到的 HTTPS 地址。为此新增了 `ZHIZHU_HOOK_ORIGIN`：这个地址**只能访问 `/hooks/…`**（聊天软件的回调），管理页面、员工页面和接口都访问不到；知筑本身仍然只在这台电脑上监听。

推荐用 Cloudflare Tunnel（免费），条件是公司有一个托管在 Cloudflare 的域名：

1. 在 Cloudflare 的 Zero Trust 控制台建一个 Tunnel，按页面提示在这台 Windows 电脑上安装 cloudflared 并运行它给出的 `service install` 命令。
2. 给这个 Tunnel 加一个公开主机名，例如 `hooks.example.com`：
   - Path 填 `^/hooks/`
   - Service 选 HTTP，地址填 `127.0.0.1:4321`（端口按实际）
   - 在附加设置里把 HTTP Host Header 设成 `hooks.example.com`
3. 双击 `setup-company.cmd`，在“员工怎么用知筑”选 1，然后在“聊天软件回调地址”填 `https://hooks.example.com`。向导会写入 `.env`，并在 `work\tunnel\cloudflared-config.yml` 生成一份只放行 `/hooks/` 的配置样板（用命令行管理 Tunnel 时参考）。
4. 重启知筑。“聊天软件”页面会显示每个聊天软件要填的回调地址。

已经配了 `ZHIZHU_PUBLIC_ORIGIN`（员工用浏览器访问的 HTTPS 地址）的公司不需要另配，回调走同一个地址。

## 二、LINE WORKS

在 LINE WORKS Developer Console：

1. API 2.0 → 新建应用，OAuth Scopes 加 `bot.message`；在同一页发行 Service Account 和 Private Key（下载 .key 文件）。
2. Bot → 登录机器人，Callback URL 填“聊天软件”页面显示的 `https://…/hooks/line-works/…`，打开消息接收；记下 Bot ID 和 Bot Secret。在管理后台把机器人公开给成员。
3. 在知筑“插件”页面启用 LINE WORKS，填 Client ID、Client Secret、Service Account、Private Key（用记事本打开 .key 文件全部粘贴）、Bot ID、Bot Secret，点“测试连接”。
4. 要推送到某个群：把机器人拉进群，填该群的 channelId。

知筑用 Service Account 签一个 1 小时有效的凭证换取访问令牌，回调用 Bot Secret 校验签名。

## 三、Chatwork

1. 给助手单独开一个 Chatwork 账号（机器人账号），用它登录。
2. 右上角菜单 → サービス連携 → API Token，复制。
3. 同一处 → Webhook → 新建：URL 填“聊天软件”页面显示的地址，事件选“アカウントイベント”（自分へのメンション），保存后复制 Webhook 令牌。
4. 在知筑启用 Chatwork，填 API Token 和 Webhook 令牌。
5. 员工先把机器人账号加为联系人，再在和它的私聊里用 TO（或“返信”）指定它来提问；在群里也一样，回答会 TO 回提问的人。

Chatwork 的账号 Webhook 只通知“TO 到自己”的消息，所以不写 TO 的私聊消息收不到。Chatwork 不重发失败的通知，知筑收到后立即回复 200，答案另外发送。

## 四、Slack


1. api.slack.com/apps → 新建应用 → Socket Mode 打开，生成带 `connections:write` 的 App-Level Token（`xapp-…`）。
2. OAuth & Permissions → Bot Token Scopes 加 `chat:write`、`im:history`、`im:write`、`app_mentions:read`；Event Subscriptions 打开并订阅 `message.im` 和 `app_mention`；App Home 打开 Messages Tab。
3. 安装到工作区，复制 Bot User OAuth Token（`xoxb-…`）。
4. 在知筑启用 Slack，填两个令牌，点“测试连接”。要推送到频道，把应用加进频道并填频道 ID。

Slack 由知筑主动连出去，不需要公网地址。

## 五、Microsoft Teams

1. Azure 门户 → 创建 Azure Bot，类型选“单租户”（Single Tenant）。
2. 配置 → 消息终结点填“聊天软件”页面显示的地址；记下 Microsoft App ID 和 App Tenant ID；“管理密码”里新建客户端密码，复制它的“值”。
3. 频道 → 添加 Microsoft Teams。再用 Teams 开发者门户把机器人做成应用，上传到组织。
4. 在知筑启用 Teams，填 App ID、客户端密码、租户 ID，点“测试连接”。
5. 推送到频道（可选）：在频道 → 工作流 → “收到 Webhook 请求时发布到频道”，把生成的地址填进“工作流 Webhook 地址”。

知筑校验 Teams 发来的令牌（Bot Framework 签名、接收方是本机器人、serviceUrl 一致）。个人推送只能发给和机器人说过话的人：员工发绑定码时就已经说过了。

**不用 Azure 先试对话（只限演示实例）**：启动前设环境变量 `ZHIZHU_TEAMS_EMULATOR=1` 会打开“模拟器模式”。在演示实例启用 Teams 插件（App ID 等可以先不填），装好微软开源的 [Bot Framework Emulator](https://github.com/microsoft/BotFramework-Emulator/releases)，选 Open Bot，Bot URL 填“聊天软件”页面显示的 `http://127.0.0.1:4330/hooks/teams/…`，App ID 和密码留空，就可以像在 Teams 里一样发绑定码、提问。模拟器模式只接受从本机发来、自称来自模拟器、回复地址也在本机的请求；正式实例（`start.cmd`）不会打开它，通过公网回调地址来的请求也一律不认。

## 六、freee 会計

1. 用 freee 的管理员账号打开 freee アプリストア → 开发者 → 新建应用。回调 URL 保持默认的 `urn:ietf:wg:oauth:2.0:oob`，权限给会计的“参照”。记下 Client ID 和 Client Secret。
2. 在知筑启用 freee，填 Client ID 和 Client Secret，点“测试连接”，提示里会给出授权网址。
3. 打开网址，选择事业所并同意，把显示的授权码粘贴到“授权码”保存，再点一次“测试连接”，显示“已连接 freee：公司名”即可。授权码 10 分钟内有效。

访问令牌 6 小时、刷新令牌 90 天，每次刷新都会换一个新的刷新令牌，知筑会自动保存（加密）。90 天内一次都没用过的话，需要重新授权。

工具：`freee_deals`（按收入或支出、是否结清、日期、往来单位查交易）、`freee_trial_balance`（损益表或资产负债表的试算表）、`freee_partners`（按名称查往来单位）。

## 七、マネーフォワード クラウド会計

1. マネーフォワード クラウドのアプリポータル → APIキー管理 → 新規登録，“利用可能サービス”勾选“事業者情報”和“クラウド会計・確定申告”。密钥只显示一次。需要全权管理权限。
2. 在知筑启用マネーフォワード，填 API 密钥，点“测试连接”，会列出能看到的事业者和代码；把代码（如 `1234-5678`）填进“事业者代码”，再测一次。

工具：`mf_journals`（按日期查仕訳，可按科目或摘要筛选，一次最多 93 天）、`mf_trial_balance`（残高試算表，损益或资产负债）、`mf_accounts`（科目列表）。

## 八、kintone

1. 在每个要查询的应用 → 设置 → API 令牌 → 生成，权限只勾“记录查看”，保存并更新应用。
2. 在知筑启用 kintone，填 kintone 地址（`https://xxx.cybozu.com`）、应用 ID（如 `12,15`）和 API 令牌（多个用逗号分隔），点“测试连接”。

只有列出的应用能被查询。工具：`kintone_apps`（应用和字段）、`kintone_records`（用 kintone 查询语句查记录，一次最多 100 条）。

## 九、弥生会計

弥生会計 Next 的 AI 连接（MCP）预定在 2026 年 12 月以后提供，具体的连接方式和能做的操作要等弥生公布。公布以后，如果它支持用密钥连接，可以直接在知筑的“MCP 连接”里接上，不用另写插件。在那之前，弥生的数据可以导出为 CSV，再导入知筑的“数据表”。

## Google Chat（0.34.1 起）

需要 Google Workspace（个人 Gmail 账号建不了 Chat 应用）。

1. Google Cloud 控制台建一个项目，启用 Google Chat API；记下**项目编号**（Project number）。
2. IAM 与管理 → 服务账号 → 创建（不加角色）→ 密钥 → 添加密钥 → JSON，下载。
3. Google Chat API → 配置：应用名称、头像；连接设置选“HTTP 端点网址”，填“聊天软件”页面显示的 `https://…/hooks/google-chat/…`；身份验证受众选“项目编号”；允许加入空间。
4. 在知筑启用 Google Chat，填项目编号，服务账号密钥把下载的 JSON 文件内容整个粘贴进去，点“测试连接”。要推送到空间，在空间的“应用和集成 → Webhook”建一个传入 Webhook，地址填在“推送用的空间 Webhook”。

知筑用 Google 的公开密钥校验每个请求的签名（发送方 chat@system.gserviceaccount.com，受众是项目编号），先立即回复，答案用服务账号另外发送。私信的空间会记下来，定时任务结果和审批推送到这里。

## 发到聊天软件时的表格

Slack、LINE WORKS、Chatwork、Google Chat、企业微信、钉钉都不显示 Markdown 表格。回答里的表格在发出前改成一行一条：第一列加粗，其余写成“列名：值”，用逗号隔开（`modules/channels/service.mjs` 的 `untable`）。网页上的回答不受影响。

