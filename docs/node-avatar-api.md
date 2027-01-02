# 节点自定义头像

客户端在当前 Hub 以 Bearer 凭据调用。上传只接受已注册节点的稳定 `node_id`，路径段应进行 URL 编码。建议显式传入当前 `network_id`。编辑权限与节点头像 PUT 一致，节点令牌还受自身模式和 REST 写白名单约束。

## 上传

`POST /api/nodes/{node_id}/avatar/upload?network_id={network_id}`

发送 multipart/form-data，只有一个名为 `file` 的文件。复用用户头像的 PNG 校验，要求非交错 PNG，宽高各不超过 512 像素，最多 8 MiB。上传与其他上传共用限流器。成功即保存，示例响应如下。

```json
{"ok":true,"node_id":"node_example","alias":"demo","avatar_url":"/api/nodes/node_example/avatar/0123456789abcdef0123456789abcdef.png"}
```

客户端应核对成功状态、节点 ID 和相对路径后再更新本地状态。不要再次 PUT 此路径。旧 Hub 可能返回非 JSON，保留原图和预设、网址设置入口。常见错误有 400（表单或图片无效）、401（身份无效）、403（无权）、404（目标不存在或不可见）、413（超限）、415（非 multipart）、429（限流）和 503（存储容量不足）。

## 读取与恢复默认

从 `GET /api/nodes` 或上传响应取 `avatar_url`。仅对当前 Hub 的节点头像路径附带 Bearer，禁止将凭据传给外部网址。GET 按节点列表可见性校验并返回 image/png，缓存策略为 private, no-store。客户端按 Hub、登录身份、网络、节点及版本隔离图片，切换账号或失去授权时丢弃旧图。

每次替换生成新版本，原路径失效。使用已有 `PUT /api/nodes/:ref/avatar` 设置预设、HTTP(S) 网址或以 `{"avatar_url":null}` 清空。

## 运维

Hub 启动时创建 `node_avatar_uploads`，每节点一行，与用户头像分表，独立总上限 1 GiB。数据库备份和恢复应同时包含节点资料和图片表。无需新增进程、端口、目录或密钥。回滚到旧 Hub 后上传图片路径不可读取，仍可通过原 PUT 恢复默认头像。
