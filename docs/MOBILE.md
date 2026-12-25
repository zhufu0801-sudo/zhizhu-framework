# 手机上用知筑（网页版）

知筑在手机上用浏览器打开就能用，不需要上架应用商店，也不用安装 App。把它“添加到主屏幕”后，桌面上会有一个「知筑」图标，点开是全屏的，没有浏览器的地址栏，和 App 用起来差不多。

## 前提：一个 https 地址

手机必须通过 **https 地址** 访问知筑（例如 `https://zhizhu.公司域名`）。

- 知筑本身只在本机监听（`127.0.0.1`），由公司的 HTTPS 反向代理或隧道把地址转进来，启动时用 `ZHIZHU_PUBLIC_ORIGIN=https://…` 告诉知筑这个地址（见 LOCAL-TRIAL-AND-DEPLOYMENT.md）。
- 只在公司内网用：内网 HTTPS 域名即可，手机连公司 Wi‑Fi 或 VPN。
- 在外面也要用：需要公网能访问的 https 地址（公司自己的域名加反向代理，或 Cloudflare Tunnel 这类隧道）。把什么范围开放到公网由公司决定。
- 摄像头扫码（ERP 扫码页）只在 https 下可用，这是浏览器的规定。

### 先试一试：临时手机地址（不需要域名）

还没有公司域名时，可以先用 Cloudflare 的临时隧道给本机的知筑一个临时 https 地址：

1. 把 Cloudflare 官方的 `cloudflared.exe` 放到 `work\tools\`（官方下载页：developers.cloudflare.com 的 Cloudflare Tunnel downloads，选 Windows 64 位 exe；文件带 Cloudflare, Inc. 的数字签名）。
2. 知筑正在运行时，执行 `node scripts\phone-access.mjs`（桌面上的 `知筑-手机访问.cmd` 就是它）。窗口里会显示 `https://….trycloudflare.com` 地址。
3. 手机打开这个地址、登录，再按下面的步骤添加到主屏幕。

要知道的事：

- 窗口开着地址才有效；关掉窗口，所有人都打不开了。每次打开都是新地址，主屏幕图标要重新添加。8 小时后自动关闭。
- 知道地址的人都能看到登录页（没有账号进不去），只发给要用的人。
- 临时隧道会把流式回答攒齐了再发，所以手机上的回答是一次整段出现，不是一个字一个字出来。
- Cloudflare 不保证临时隧道一直可用，只适合试用。公司日常使用请用自己的域名。
- 中间有一个小中转（`scripts/phone-proxy.mjs`）：知筑只接受本机地址的请求，中转把隧道来的请求交给知筑时换成本机地址；只有来自同一个隧道地址的写入会被放行，其他网站的跨站写入照样被拒绝。知筑本身不改设置、不重启。

## 添加到主屏幕

**iPhone / iPad（Safari）**

1. 用 Safari 打开知筑的 https 地址并登录。
2. 点底部的「分享」按钮（方框加向上箭头）。
3. 选「添加到主屏幕」，名称保持「知筑」，点「添加」。

**安卓（Chrome / Edge）**

1. 用 Chrome 打开知筑的 https 地址并登录。
2. 点右上角「⋮」→「添加到主屏幕」或「安装应用」。

从主屏幕图标打开后先到提问页（`/ask`）。登录状态和浏览器里一样保留；退出登录后需要重新登录。

## 手机上适合做的事

| 页面 | 手机上 |
| --- | --- |
| 提问 `/ask` | 主要入口。提问、看回答和引用、翻历史对话 |
| 员工入口 `/portal` | 提问、反馈 |
| 审批 `/approvals` | 看助手提出的操作，通过或拒绝 |
| ERP 扫码 | 用摄像头扫条码，入库、出库、调拨 |
| 数据表 | 查看和筛选；大量录入建议用电脑 |
| 工作台 `/` | 能用。页面列表收在顶部「菜单」里，点开再选 |

配置类页面（知识接入、模型连接、插件、部门与 SSO 等）在手机上能打开，但表单多，建议用电脑。

## 实现要点（给维护的人）

- `public/manifest.webmanifest` 和 `public/icons/` 下 4 个图标；在 `modules/core/static-files.mjs` 登记。
- `modules/core/http.mjs` 在每个 HTML 页面（含插件页面）的 `<head>` 里加上清单、主题色、苹果的主屏幕标签和图标，页面文件本身不用改；图标按 `image/png`、清单按 `application/manifest+json` 返回。
- 触摸设备上输入框字号不小于 16px（`style.css`、`portal.css`、`ask.css`），否则 iPhone 点输入框时会把页面放大。
- 工作台在 620px 以下把页面列表折叠到「菜单」按钮里（`public/app.js` 的 `phoneNav`）。
- 没有 Service Worker，不做离线：知筑的内容都要实时从服务器取，离线缓存反而会让人看到旧数据。
- 测试：`test/mobile-web.test.mjs`。
