# Teable 和知筑共用登录（单点登录）

## 场景

公司在知筑旁边用 Teable 做多维表格。员工要记两套账号密码，离职时也要在两边分别停用。

## 做法

- 知筑提供标准的 OpenID Connect（授权码模式），作为身份提供方：
  - 发现文档：`/.well-known/openid-configuration`
  - 授权：`/oidc/authorize`
  - 换令牌：`/oidc/token`（支持 client_secret_basic 和 client_secret_post）
  - 用户信息：`/oidc/userinfo`
  - 公钥：`/oidc/jwks`（RS256；私钥用主密钥加密保存）
- 登录流程：在 Teable 点“用 OIDC 登录”→ 跳到知筑：
  - 没登录的，先登录，登录后自动回到授权；
  - 已登录的，直接发授权码 → Teable 换到 id_token，里面有邮箱和名字。
- 授权码 60 秒有效，只能用一次；访问令牌 10 分钟有效。
- 只给知筑的企业成员发码（实施维护账号除外）。客户端可以限定只允许某几家企业。每次登录都写进那家企业的操作日志。
- 客户端由运维在知筑服务器的环境变量里登记（不在页面上改，避免被误改）：

```
ZHIZHU_OIDC_CLIENTS=[{"id":"teable","secret":"<至少24位随机字符>","redirectUris":["https://table.example.com/api/auth/oidc/callback"],"name":"Teable"}]
```

- Teable 这边按它的文档设置环境变量，然后重启：

```
BACKEND_OIDC_CLIENT_ID=teable
BACKEND_OIDC_CLIENT_SECRET=<同一个密钥>
BACKEND_OIDC_CALLBACK_URL=https://table.example.com/api/auth/oidc/callback
BACKEND_OIDC_AUTHORIZATION_URL=https://app.example.com/oidc/authorize
BACKEND_OIDC_TOKEN_URL=https://app.example.com/oidc/token
BACKEND_OIDC_USER_INFO_URL=https://app.example.com/oidc/userinfo
BACKEND_OIDC_ISSUER=https://app.example.com
BACKEND_OIDC_OTHER={"scope":["openid","email","profile"]}
SOCIAL_AUTH_PROVIDERS=oidc
```

## 为什么这样做

- Teable 的自部署版原生支持通用 OIDC，只要加环境变量，不需要改它的代码（Teable 是 AGPL，按要求原样部署）。
- 知筑本来就是公司的账号中心（成员、角色、离职），让它当身份提供方，离职时停用一处就够了。

## 不做什么

- 不做刷新令牌、注销同步、动态客户端注册。
- 不把知筑的角色同步成 Teable 的权限，Teable 里的空间权限仍在 Teable 里管。
- 不提供“隐式模式”。

## 异常情况

- 客户端不存在，或回调地址不完全一致：显示“登录请求无效”，不跳转。
- 不是允许企业的成员：403。
- 授权码过期、已用过、不是这个客户端的、回调地址不一致：`invalid_grant`。
- 客户端密钥错误：401。
- 访问令牌无效：401。
- 没登记任何客户端时，这些地址都返回 404。

