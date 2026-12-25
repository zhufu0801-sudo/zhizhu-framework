# 异地备份

## 场景

知筑和 Teable 在同一台服务器上，本地备份也在这台服务器上。如果服务器坏了、被误删或者被入侵，本地备份会和数据一起没了。

## 做法

- 原来的自动备份每天做一次：加密 → 在子进程里试着恢复一遍，校验通过 → 才算成功。
- 现在，每次成功后，再把**同一个已经加密的文件**传到另一处兼容 S3 的存储，例如 Cloudflare R2、AWS S3、Wasabi，或者别的办公室的 MinIO。
- 存储那边只保留最近的 N 份（默认 14 份），更早的自动删除。
- 请求用 AWS Signature V4 签名（没有用 SDK），文件用流式上传。
- 只允许 HTTPS。设置检查会拦下：不是 HTTPS 的地址、带路径的地址、无效的桶名、缺少密钥、保留份数超出 1–365、有问题的前缀。
- 异地上传失败，**不影响**本地备份。失败的原因会显示在运维页“异地备份”一行，并写进服务器日志。
- 设置方法（运维在服务器的环境变量里填）：

```
ZHIZHU_OFFSITE_ENDPOINT=https://<账号>.r2.cloudflarestorage.com
ZHIZHU_OFFSITE_BUCKET=zhizhu-backups
ZHIZHU_OFFSITE_REGION=auto
ZHIZHU_OFFSITE_ACCESS_KEY_ID=...
ZHIZHU_OFFSITE_SECRET_ACCESS_KEY=...
ZHIZHU_OFFSITE_PREFIX=zhizhu/
ZHIZHU_OFFSITE_KEEP=14
```

前提是已经设置了本地自动备份（`ZHIZHU_BACKUP_DIR`、`ZHIZHU_BACKUP_PASSWORD`）。

## 为什么这样做

- 传出去的是加密后的文件：存储服务商只能看到密文，备份口令只有公司自己知道。
- 只有校验能恢复的备份才会被传出去，异地不会存进坏文件。
- 用 S3 兼容接口，几乎所有对象存储都能用，可以按价格和所在地区选。

## 不做什么

- 不在页面上填写存储密钥（运维设置，不进数据库）。
- 不备份 Teable 自己的数据库（它在服务器上另有每日备份），以后可以把那个目录也传过去。
- 不自动从异地恢复：恢复要人来做，按 docs/MAINTENANCE.md 的步骤。

## 异常情况

- 存储返回错误（签名错、空间不足、网络断了）：本地备份照样成功，记下错误原因。
- 上传完成后，列出和删除旧文件失败：这次算失败，下次会重试删除。

