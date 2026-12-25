// Magpie / OpenCode provider plugin: 联通元景 MaaS (ai-yuanjing.com)
// Upstream: OpenAI-compatible chat completions (TokenPlan path).
//
// 事实来源：UniWork 1.1.4 本机 config.yaml（2026-12-21）
//   api: https://maas-api.ai-yuanjing.com/openapi/compatible-mode/token-plan/v1
//   models / context_length / supports_vision 均取自该文件。
//
// v0.2.0：内置本机 UniWork 密钥自动解密
//   - 登录时输入 auto：从本机 %LOCALAPPDATA%\uniwork\*\home\.env 解出当前 key（enc:v1 / AES-256-GCM）
//   - 运行期遇 401/403：自动重读 .env，换 key 重试一次并写回 magpie 凭据存储（key 轮换自愈）
//   加密实现与 hermes_cli/uniwork_capability_migration.py 的 _decrypt_uniwork_key 一致。

const PROVIDER = "yuanjing"
const BASE = "https://maas-api.ai-yuanjing.com/openapi/compatible-mode/token-plan/v1"
const ENC_PREFIX = "enc:v1:"
const ENV_VAR = "DESKTOP_MT_MAAS_API_KEY"
const PROBE_MODEL = "deepseek-v4.1-flash"
const ABORT_400_SIG = "Request is disconnected from the client side"
const API_HOST = "maas-api.ai-yuanjing.com"

// 元景是国内服务：宿主进程带系统代理（HTTPS_PROXY，如 Clash 127.0.0.1:7890）时把上游域名写进 NO_PROXY，直连。
// Bun 的 fetch 每次请求时读 NO_PROXY（1.5.0 实测：死代理+NO_PROXY=200）。
if (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy) {
  for (const k of ["NO_PROXY", "no_proxy"]) {
    const cur = (process.env[k] || "").split(",").map((s) => s.trim()).filter(Boolean)
    if (!cur.includes(API_HOST)) process.env[k] = [...cur, API_HOST].join(",")
  }
}

const MODELS = {
  "deepseek-v4.1-flash": {
    name: "DeepSeek V4.1 Flash",
    limit: { context: 512000, output: 32768 },
    reasoning: true,
    tool_call: true,
    modalities: { input: ["text", "image"] },
  },
  "deepseek-v4-flash": {
    name: "DeepSeek V4 Flash",
    limit: { context: 512000, output: 32768 },
    reasoning: true,
    tool_call: true,
  },
  "hy4.1-flash": {
    name: "Hy4.1-Flash",
    limit: { context: 512000, output: 32768 },
    reasoning: true,
    tool_call: true,
    modalities: { input: ["text", "image"] },
  },
  "glm-5.2": {
    name: "GLM 5.2",
    limit: { context: 240000, output: 32768 },
    reasoning: true,
    tool_call: true,
  },
  "yuanjing-smart-router-balanced": {
    name: "元景智能路由 · 均衡",
    limit: { context: 512000, output: 32768 },
    reasoning: true,
    tool_call: true,
    modalities: { input: ["text", "image"] },
  },
  "yuanjing-smart-router-reliable": {
    name: "元景智能路由 · 至强",
    limit: { context: 512000, output: 32768 },
    reasoning: true,
    tool_call: true,
    modalities: { input: ["text", "image"] },
  },
}

// ---------- 本机 UniWork 密钥自动解密 ----------
async function localKey() {
  try {
    const fs = await import("node:fs")
    const path = await import("node:path")
    const os = await import("node:os")
    const crypto = await import("node:crypto")
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
    const root = path.join(local, "uniwork")
    if (!fs.existsSync(root)) return null
    const homes = fs
      .readdirSync(root)
      .map((id) => ({ id, home: path.join(root, id, "home") }))
      .filter((h) => fs.existsSync(path.join(h.home, ".env")))
    if (!homes.length) return null
    let pick = homes[0]
    if (homes.length > 1) {
      const running = (h) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(h.home, "gateway_state.json"), "utf8")).gateway_state === "running"
        } catch {
          return false
        }
      }
      pick = homes.find(running) || homes[0]
    }
    const txt = fs.readFileSync(path.join(pick.home, ".env"), "utf8")
    let raw = null
    for (const line of txt.split(/\r?\n/)) {
      const t = line.trim()
      if (t.startsWith(ENV_VAR + "=")) {
        raw = t.slice(ENV_VAR.length + 1).trim().replace(/^["']|["']$/g, "")
        break
      }
    }
    if (!raw) return null
    if (!raw.startsWith(ENC_PREFIX)) return raw || null // 明文时代兼容
    const aesKey = crypto.createHash("sha256").update("UniWork/config.json/api-key/v1").digest()
    const buf = Buffer.from(raw.slice(ENC_PREFIX.length), "base64")
    if (buf.length < 12 + 16) return null
    const d = crypto.createDecipheriv("aes-256-gcm", aesKey, buf.subarray(0, 12))
    d.setAuthTag(buf.subarray(buf.length - 16))
    const plain = Buffer.concat([d.update(buf.subarray(12, buf.length - 16)), d.final()]).toString("utf8").trim()
    return plain || null
  } catch {
    return null
  }
}

// 登录前真实校验一次
async function probe(key) {
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(BASE + "/chat/completions", {
        method: "POST",
        headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: PROBE_MODEL,
          messages: [{ role: "user", content: "reply with exactly: OK" }],
          max_tokens: 500,
        }),
      })
      if (r.status === 200) return { ok: true }
      const t = await r.text()
      if (r.status === 400 && attempt === 0 && (t.includes(ABORT_400_SIG) || t.includes("Abort request"))) {
        await new Promise((s) => setTimeout(s, 700)) // 上游瞬断（尚未输出内容）→ 重试一次
        continue
      }
      if (r.status === 403) {
        const rotated = t.includes('"code":16') || t.includes('"code": 16')
        return { ok: false, error: rotated ? "key 不受认可或已被 UniWork 轮换吊销（403 code 16）" : "key 无效（403）：" + t.slice(0, 120) }
      }
      return { ok: false, error: `验证失败 HTTP ${r.status}：${t.slice(0, 120)}` }
    } catch (e) {
      return { ok: false, error: "网络错误：" + e.message }
    }
  }
}

// 上游偶发 abort 的 400 签名（clone 后读，不消费原响应体；非 400 不 clone，零开销）
async function looksLikeAbort400(res) {
  try {
    if (res.status !== 400) return false
    const t = await res.clone().text()
    return t.includes(ABORT_400_SIG) || t.includes("Abort request")
  } catch {
    return false
  }
}

export const YuanjingMaaSPlugin = async ({ client } = {}) => ({
  // 供应商声明：magpie 未登录时也显示这 5 个模型
  config: async (cfg) => {
    cfg.provider ??= {}
    cfg.provider[PROVIDER] ??= {
      name: "元景 MaaS (UniWork TokenPlan)",
      npm: "@ai-sdk/openai-compatible", // chat completions
      api: BASE,
      models: MODELS,
    }
  },

  auth: {
    provider: PROVIDER,
    methods: [
      {
        type: "api",
        label: "元景 MaaS API Key",
        placeholder: "sk-…（或 auto）",
        prompts: [
          {
            type: "text",
            key: "raw",
            message: "API key：直接回车或输入 auto = 自动读取本机 UniWork；否则粘贴 sk-… key",
            placeholder: "auto",
          },
        ],
        // authorize：prompt 输入 auto/空 → 自动解密本机 .env；输入 sk-… → 直接校验
        async authorize(inputs) {
          const k0 = String(inputs?.raw ?? inputs?.key ?? (typeof inputs === "string" ? inputs : "") ?? "").trim()
          const wantAuto = !k0 || k0.toLowerCase() === "auto"
          let key = wantAuto ? "" : k0
          if (!key) key = (await localKey()) || ""
          console.error("[yuanjing] authorize:", wantAuto ? "auto 模式" : "手动粘贴", "→", key ? "key len=" + key.length : "未取得 key")
          if (!key) {
            return { type: "failed", error: wantAuto ? "本机未找到可自动读取的 UniWork 密钥（检查 %LOCALAPPDATA%\\uniwork\\*\\home\\.env）" : "未输入 key" }
          }
          const p = await probe(key)
          if (!p.ok) return { type: "failed", error: p.error }
          return { type: "success", key, metadata: { source: wantAuto ? "local-uniwork-env" : "manual" } }
        },
      },
    ],
    // 每个请求带上 key；401/403 时自动重读本机 .env 换 key 重试一次（key 轮换自愈）
    async loader(getAuth) {
      const auth = await getAuth()
      if (auth?.type !== "api") return {}
      let key = String(auth.key ?? "").trim()
      if (!key) return {}

      const call = (k, input, init) => {
        const headers = new Headers(init?.headers ?? {})
        headers.set("authorization", `Bearer ${k}`)
        return fetch(input, { ...init, headers })
      }
      const bodyRetryable =
        init => init?.body == null || typeof init.body === "string" || init.body instanceof Uint8Array || ArrayBuffer.isView(init.body)

      return {
        baseURL: BASE,
        async fetch(input, init) {
          let res = await call(key, input, init)
          if ((res.status === 401 || res.status === 403) && bodyRetryable(init)) {
            const fresh = (await localKey()) || ""
            if (fresh && fresh !== key) {
              key = fresh
              try {
                await client?.auth?.set?.({ path: { id: PROVIDER }, body: { type: "api", key: fresh } })
              } catch {}
              res = await call(key, input, init)
            }
          }
          // 上游偶发瞬断（POST 直接回 400，Agent 侧尚未收到任何流式内容）→ 等 700ms 重试一次
          if (bodyRetryable(init) && (await looksLikeAbort400(res))) {
            await new Promise((r) => setTimeout(r, 700))
            res = await call(key, input, init)
          }
          return res
        },
      }
    },
  },
})
