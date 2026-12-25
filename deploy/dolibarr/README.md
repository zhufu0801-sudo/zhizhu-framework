# 在知筑旁边装一套 Dolibarr

给没有现成 ERP、又想让客户看到“真的 ERP 在动”的场合用。怎么和知筑连，见 `docs/ERP.md` 2.8。

- 原样使用官方镜像 `dolibarr/dolibarr:24.0.4`，不改它的代码（Dolibarr 是 GPL-3）。
- 两个容器：网页和 MariaDB。内存上限合计 704 MB，装之前空闲不到 700 MB 就不装。
- 网页只绑定本机 `127.0.0.1:8730`，外面经 nginx 访问；接口 `/api` 对外关闭，只有同一台机器上的知筑能用。

## 安装

```bash
sudo bash deploy/dolibarr/install.sh erp.example.co.jp   # 第一次要几分钟建表
sudo dolibarr-admin-password                             # 自己设管理员密码，不会显示
```

然后照 `nginx.conf.example` 配好网址和证书。

脚本会随机生成数据库密码、临时管理员密码和实例编号，放在 `/opt/dolibarr/secrets/`（只有 root 能进），不在屏幕上显示。重复执行不会动已有的密码和数据。

第一次启动时 `init/10-zhizhu.php` 会：打开库存、产品、接口等模块；禁止库存变成负数；建一个只有库存和产品权限的用户 `zhizhu`；放一批虚构库存（两个仓库、7 个物料）。不要虚构库存时，安装前设 `DOLI_ZHIZHU_DEMO=0`。

密码默认至少 12 位，改 `/opt/dolibarr/.env` 里的 `DOLI_PASSWORD_MIN` 可以放短。登录页外网能打开，所以同一个地址一天内输错 10 次就不让再试，到第二天才恢复；自己被挡住时，再执行一次 `dolibarr-admin-password` 就解除。页面上不能上传扩展程序，管理员也不行。

## 接到知筑

1. 用 `admin` 登录 Dolibarr，打开用户 `zhizhu` 的页面（`/user/card.php?id=2`），在“接続のための資格情報”里的“APIのトークン”（显示为“非表示”）上停一下，点出现的复制图标。
2. 知筑“ERP 与扫码 → 连接向导”，选 Dolibarr，地址填 `http://127.0.0.1:8730`，贴上密钥。
3. 知筑仓库的“ERP 里的仓库编码”填 `HQ-01` 和 `F1-01`。

## 日常

| 事情 | 做法 |
| --- | --- |
| 备份 | 每天 3:50 自动备份数据库到 `/opt/dolibarr/backups/`，留 7 份；手动备份用 `dolibarr-backup` |
| 停一会儿（演示断网） | `docker compose -f /opt/dolibarr/compose.yaml --env-file /opt/dolibarr/.env stop web`，恢复用 `start web` |
| 卸掉 | 先在知筑里停用这个连接，再 `docker compose … down`；数据在 `/opt/dolibarr/data/`，确认不要了再自己删 |

`secrets/instance_id` 不能换：接口密钥是用它加密保存的，换了以后所有密钥都会失效。
