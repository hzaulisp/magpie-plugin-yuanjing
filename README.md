# 联通元景 MaaS · Magpie / OpenCode 插件

把「联通元景 MaaS」（ai-yuanjing.com，OpenAI 兼容接口）接入 [magpie](https://usemagpie.ai)，作为供应商 `yuanjing`，所有 Agent（Claude Code、Codex、OpenCode、Cursor 等）都能用 `yuanjing/<模型名>` 调用。

## 安装

```bash
magpie plugin add github:hzaulisp/magpie-plugin-yuanjing
magpie plugin login yuanjing     # 提示时直接回车（或输 auto）：自动读取本机 UniWork 密钥
magpie provider test yuanjing    # ✓ chat · deepseek-v4.1-flash
magpie claude yuanjing/deepseek-v4.1-flash   # 例：Claude Code 用它
```

也可以本地目录安装：`magpie plugin add <本文件夹路径>`。

应用内：插件 → 添加插件 → 填仓库地址或文件夹路径 → 在「元景 MaaS」一行登录，提示里输 `auto`（或回车）即可。

## 自动解密 + 轮换自愈（v0.2.0 起）

- **登录自动解密**（Windows + 已装 UniWork 1.1.4+）：登录时输入 `auto`（或留空回车），插件自动定位本机 `%LOCALAPPDATA%\uniwork\*\home\.env`（多实例取 `gateway_state: running` 的那个），解出 `DESKTOP_MT_MAAS_API_KEY` 明文，真实探活通过后存入 magpie。没装 UniWork 的机器直接粘贴自己的 `sk-…` key。
- **轮换自愈**：UniWork 重新配置会导致 key 轮换、旧 key 被吊销（401/403）。插件的 `fetch` 会自动重读 `.env` 拿新 key 重试当次请求，并通过 `client.auth.set` 写回 magpie 凭据存储——Agent 侧无感，不用重新登录。
- 原理：UniWork 1.1.4 起 `.env` 里 `DESKTOP_MT_MAAS_API_KEY` 以 `enc:v1:` 密文存放，格式 `enc:v1:<base64(12B nonce | AES-256-GCM 密文+16B tag)>`，密钥是固定值 `sha256("UniWork/config.json/api-key/v1")`（与 UniWork 官方 `hermes_cli/uniwork_capability_migration.py` 的 `_decrypt_uniwork_key` 同一算法）。

## 稳定性加固（v0.2.1）

- **绕开系统代理**：元景是国内服务。插件加载时把 `maas-api.ai-yuanjing.com` 写进进程 `NO_PROXY`——本机有系统代理（Clash 等 `HTTPS_PROXY`）时直连，不走代理中转。
- **瞬断自动重试**：上游偶发在生成开始前掐断请求，返回 `400 … Request is disconnected from the client side (type 3). Abort request`（实测 47s / 102s 长流式经代理与直连均正常，属上游偶发）。此时 Agent 尚未收到任何内容，插件等 700ms 自动重试一次。

## 供应商信息

- **base_url**：`https://maas-api.ai-yuanjing.com/openapi/compatible-mode/token-plan/v1`
- **协议**：OpenAI Chat Completions（`<base_url>/chat/completions`）
- **鉴权**：`Authorization: Bearer <key>`（key 只存 magpie 自己的 `plugin-auth.json`）

| 模型名 | 调用名 | 上下文 | 视觉 |
|---|---|---|---|
| DeepSeek V4.1 Flash（默认） | `yuanjing/deepseek-v4.1-flash` | 512,000 | ✅ |
| DeepSeek V4 Flash | `yuanjing/deepseek-v4-flash` | 512,000 | — |
| Hy4.1-Flash | `yuanjing/hy4.1-flash` | 512,000 | ✅ |
| GLM 5.2 | `yuanjing/glm-5.2` | 240,000 | — |
| 元景智能路由 · 均衡 | `yuanjing/yuanjing-smart-router-balanced` | 512,000 | ✅ |
| 元景智能路由 · 至强 | `yuanjing/yuanjing-smart-router-reliable` | 512,000 | ✅ |

## API Key 从哪来

- **Windows 且装了 UniWork 1.1.4+**：登录时输入 `auto`，插件自动解密本机当前 key。
- **其他情况**：在元景 MaaS 控制台（ai-yuanjing.com）创建自己的 API Key，登录时粘贴。

> 注意：UniWork 重配会轮换 key 并吊销旧值（403 `{"code":16,"msg":"鉴权失败"}`）。v0.2.0 起插件自动跟随轮换，无需手动处理。

## 已实测（2026-12-21，真实 key + 真实 magpie 0.1.6995）

- ✅ 5 个模型逐一 `chat/completions` 返回 200 / content=`OK`
- ✅ 2026-12-24 新增 `hy4.1-flash`：文本 200/OK，读 4×4 纯红图正确答 `Red`
- ✅ 2026-12-24 `元景智能路由·均衡 / 至强` 已支持读图（同一张图均答 `Red`），插件已补视觉声明
- ✅ 两条 base 路径当前均可用：`token-plan`（插件所用）与配置文件里出现的 `unicom-token-plan`
- ✅ 工具调用：返回真实 `tool_calls`（function name + arguments）
- ✅ 视觉：`deepseek-v4.1-flash` 读图返回 200
- ✅ 流式：SSE 分块正常
- ✅ `max_tokens=131072` 被接受，无服务端上限校验报错
- ✅ 端到端：`magpie plugin add` → `login`（auto 自动解密）→ `provider test yuanjing` = `✓ chat 500 ms`
- ✅ 插件机制测试 13 项全过（含 403→自动换 key→重试 200→写回凭据）
- ✅ 上游无 `/models`、`/usage` 端点（均 404），模型列表为静态声明，故无 usage 钩子

## 已知坑

- base 路径是 **`token-plan`**（有些环境曾是 `unicom-token-plan`，以实际为准），且**末尾不要再叠一层 `/v1`**（否则 400 `{"code":1004,"msg":"当前请求路径错误，请使用 TokenPlan 专用路径发起请求"}`）。
- 手工 curl 验证别用 `max_tokens:10`：默认模型是推理模型，配额被 reasoning 烧光，返回 200 但 content 为空（`finish_reason=length`）；用 ≥500。
- key 无效两种报错：403 `{"code":1000,"msg":"Token不合法"}`（key 本身不对/把密文直当 key）；403 `{"code":16,"msg":"鉴权失败"}`（key 曾有效但已被吊销轮换）。

## 文件

- `index.mjs` — 插件本体（OpenCode v1 形状，唯一导出 `YuanjingMaaSPlugin`）
- `package.json` — 含 magpie 元数据（名称 / 简介 / 并发上限）
- `LICENSE` — MIT
