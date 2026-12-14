# 2Libra 图鉴

2Libra 徽章图鉴:浏览徽章数据,支持搜索、筛选、排序、分页与详情分享;「潘多拉事件」页以纯表格展示事件记录,支持按稀有度与 tier_code 排序;「互动统计」页汇总登录用户打赏与表情互动的四个方向(打赏给他人、收到的打赏、送出的表情、收到的表情)的金额、次数与去向排名;内置浅色/深色主题切换;支持使用 2libra 账号 OAuth 登录(Cloudflare Worker 代理授权码交换并签发会话),登录后自动标记已获得的徽章并可按获得状态筛选。站点包含徽章图鉴、潘多拉事件、互动统计、赞助墙、GIF 工具与更新记录六个页面。

> 数据说明:当前收录 34 条徽章记录、202 条潘多拉事件记录(按效果去重后,页面按事件名合并为 29 组)。本站不宣称是完整官方图鉴,也不推断稀有度名称、获取有效期或当前可获取状态。

## README 嵌入徽章

单文件、自动跟随浅色/深色主题:

```md
<a href="https://2libra-dex.vhxubo.com/">
  <img alt="2Libra 图鉴" src="https://2libra-dex.vhxubo.com/2libra-dex-badge.svg" width="236" height="40">
</a>
```

徽章 SVG 在 `public/2libra-dex-badge.svg`,内嵌 `@media (prefers-color-scheme: dark)`;GitHub/GitLab 等渲染器切主题时自动换色,不需要两份文件。

## 技术栈

- Vite + React 19 + TypeScript
- Tailwind CSS 4 + shadcn/ui 风格组件(Radix primitives)+ Lucide 图标
- TanStack Table(表格视图)、React Router(URL 状态同步)
- Cloudflare Worker(登录 API:`/api/auth/*`)+ 静态资产部署
- PWA(Web App Manifest + Service Worker,可安装、离线回退)
- Vitest + React Testing Library
- pnpm 管理依赖

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 启动开发服务器(`/api/auth` 代理到本地 wrangler,须另开 `pnpm dev:worker`) |
| `pnpm dev:worker` | 启动 Worker + 静态资产本地服务(需先 `pnpm build` 产出 `dist/`,读取 `.dev.vars`) |
| `pnpm build` | 类型检查 + 产出 `dist/` 静态文件 |
| `pnpm preview` | 本地预览构建产物(自动带 SPA 回退) |
| `pnpm typecheck` | 类型检查(`tsc -b` + worker 独立 tsconfig) |
| `pnpm lint` | ESLint 检查 |
| `pnpm test` | 运行全部测试(Vitest,单次) |
| `pnpm test:watch` | 测试-watch 模式 |

## 本地开发与部署

### 环境准备

- Node.js 26(`mise.toml` 已固定,可用 `mise install` 安装)与 pnpm;Wrangler 是项目 devDependency,无需全局安装。
- `pnpm install` 安装依赖。
- 需要登录联调时,在项目根创建 `.dev.vars`(已 gitignore):

  ```dotenv
  OAUTH_CLIENT_ID=<2libra 应用的 client_id>
  OAUTH_CLIENT_SECRET=<2libra 应用的 client_secret>
  OAUTH_REDIRECT_URI=<与 2libra 注册值完全一致的回调地址>
  AUTH_SESSION_KEY=<任意高强度随机串,用于会话签名>
  ```

  未配置 OAuth 变量时 `/api/auth/config` 返回 503,前端登录按钮显示「登录暂未开放」,赞助墙也降级为「暂未开放」。赞助墙上传用的是登录用户自己的令牌(scope `upload`),不需要额外的图床密钥。

### 方式一:Vite 开发服务器(日常开发)

```sh
pnpm dev    # 默认 http://localhost:5173
```

`/api/badge-icon` 由 Vite 直接代理到 R2,不依赖 Worker;`/api/auth/*` 代理到 `http://127.0.0.1:8787`,需要登录或个人数据时另开一个终端启动 Worker:

```sh
# 终端 1:wrangler dev 通过 assets 绑定读取 dist/,必须先构建
pnpm build && pnpm dev:worker    # 默认 http://localhost:8787

# 终端 2:页面统一从 Vite 地址访问
pnpm dev
```

### 方式二:Worker 本地一体化(贴近生产)

```sh
pnpm build
pnpm dev:worker    # 访问 wrangler 输出的地址,默认 http://localhost:8787
```

此方式由 Worker 一并提供静态资产、`/api/auth/*` 与 SPA 回退,行为与生产一致。修改前端代码后需重新 `pnpm build`,Worker 才会看到新产物。

### 构建预览与校验

```sh
pnpm typecheck && pnpm lint && pnpm test
pnpm build && pnpm preview    # 默认 http://localhost:4173
```

访问 `http://localhost:4173/badges?badge=followers` 应能正常打开详情弹窗,用于验证 SPA 回退;部署到纯静态托管时同样需要配置回退,见下方「部署(其他静态托管)」。

### 常见问题

- 登录按钮显示「登录暂未开放」:`.dev.vars` 缺少 OAuth 配置或会话密钥,`/api/auth/config` 返回 503。
- `/api/auth` 返回 502 / `ECONNREFUSED`:Worker 未启动、端口不是 8787,或未执行 `pnpm build` 导致 `dist/` 缺失。
- 授权回跳失败:`OAUTH_REDIRECT_URI` 必须与 2libra 应用的注册值完全一致;完整授权回跳需在注册域名下进行,本地主要调试 API 与界面表现。
- `.dev.vars`、`.wrangler/`、`dist/` 均已 gitignore,不会入库。

## 数据更新

徽章数据保存在根目录 `badges.json`,构建时直接导入(`src/features/badges/data.ts`)。文件结构为 `{ meta: { badgeCount, updatedAt }, badges: [...] }`,`meta.badgeCount` 为徽章数,`meta.updatedAt` 为数据日期(YYYY-MM-DD),图鉴页头部展示为"数据更新于"。更新 `badges.json` 后重新构建部署即可,页面与测试均从该 JSON 读取。

字段含义:`id / name / icon / level(T0–T3) / rate(获得率,%) / condition(获取条件) / attrType(佩戴属性·描述) / attr(属性文本)`。`rate` 数值不准确,页面(卡片、详情、表格)不展示,排序也不使用;`attrType` 同样不在徽章信息中展示,也不提供筛选(工具栏、GIF 选择弹窗与 URL 参数均已移除),页面只展示 `attr` 属性文本。

### PWA 与离线缓存

- `public/manifest.webmanifest`:应用名、短名、`start_url: /`、`display: standalone`、主题/背景色与四组图标(192/512、maskable、apple-touch)。`index.html` 链接 manifest 与 iOS 元信息,浏览器可"安装到桌面/主屏幕"。
- `public/icons/`:由 `favicon.svg` 生成的 PNG 图标;`icon-maskable-512.png` 为纯蓝底 + 安全区内图形,适配 Android 自适应图标。
- `public/sw.js`:一个 Service Worker 同时负责 PWA 外壳与图标缓存。
  - 应用外壳:install 预缓存 `/`、`index.html`、manifest 与图标(单个失败不阻断安装);导航请求 network-first,离线回退缓存的 `index.html`,SPA 子路由可直接打开;`/assets/**`、`/icons/**`、favicon 与 manifest 走 cache-first。
  - 图标:图标托管在 2libra 的 R2(`https://r2.2libra.com/badge/...`,小图标在 `svg/` 子目录),只增不改,因此上游 `r2.2libra.com/badge/**` 与同源兜底代理 `/api/badge-icon` 走 cache-first、命中不回源;只缓存成功响应,新增图标当日即可用。
  - API(`/api/**`,图标代理除外)与非同源请求一律放行,不缓存会话等动态数据;其他缓存前缀不触碰。
  - 缓存名 `badge-icons-v1` / `2libra-shell-<最近更新日期>`(旧版无日期注册沿用 `2libra-shell-v1`),`activate` 清理同前缀旧版本。
- `src/lib/pwa.ts`:`registerPwa()` 在 `load` 之后注册 `/sw.js?updated=<YYYY-MM-DD>`,不支持或注册失败时静默降级。`src/main.tsx` 调用。日期变化即更换 SW 脚本地址并触发安装,外壳缓存名随日期变化,确保当天更新后的静态资源不被旧缓存命中。
- 首次在线访问后,再次打开(含刷新、重开标签页、离线)可从 Cache Storage 命中外壳与已访问过的资源;GIF 生成时 `fetchIconBlob` 的直连请求同样被图标缓存命中。

### 潘多拉事件数据

潘多拉事件数据保存在根目录 `pandora.json`,构建时直接导入(`src/features/pandora/data.ts`)。文件结构为 `{ meta: { eventCount }, events: [...] }`,每条事件保留 `id / payload / created_at`,`payload` 内含 `rarity(bronze·silver·gold·purple) / tier_code / event_code / event_name / event_title / rolled_value(可为 null)`。数据按 `created_at` 从新到旧存放,页面不展示时间列,`created_at` 仅作同稀有度/同 tier_code 内的排序回退;`message` 字段与 `event_name：event_title` 重复,接入时丢弃。

更新 `pandora.json` 后重新构建部署即可,页面与测试均从该 JSON 读取。

## 赞助墙(/sponsor-wall)

把「谁打赏过我」渲染成一张可嵌进 README / 博客的图。逻辑迁移自 [2libra-sponsor-wall](https://github.com/vhxubo/2libra-sponsor-wall),渲染全部在 Worker 内完成。

登录后页面先按当前用户名查 KV:已经有自己发布过的墙就直接展示这张图和固定链接,按钮显示「重新生成」;没有才显示「生成赞助墙」的空态。宽度固定 800、人数固定取前 60 位,图片左下角固定写赞助墙的线上完整路径、右下角固定写生成时间。新生成的图先出预览并保留旧链接(会提示上传后切换),可以下载 2 倍 PNG / 矢量 SVG,也可以「上传成固定链接」;重新上传后固定链接会自动指向新图。

「下方链接仍指向上一版」只在**真的拿到一张新预览**时才出现:页面按预览对象判断链接是否指向当前这张,所以重新生成失败(冷却、网络、上游 500)不会把一张其实已经上传的图误标成上一版,上传失败重试成功后提示也会立刻消失。上传冷却按「本次生成凭据」记时,同一版图不能连点重传,但重新生成后马上就能再传。

上传成功后，图片下方提供固定图片地址、最简单的一行图片链接 `![2libra 赞助者墙](地址)`（一键复制，稳定地址自带深浅色适配，直接贴 README / 博客即可）、主题自适应的 `<picture>` 嵌入代码，以及居中的 HTML 片段。主题自适应写法按页面主题选择 `?theme=light` 或 `?theme=dark`，浅色和深色原图也可分别打开；只有图床直链的旧记录不显示主题自适应区块，只留最简单图片链接。

### 大家的墙(使用人数)

页面最上方是公开的「大家的墙」:醒目的「已有 N 人在用赞助墙」+ 已上传墙的缩略图网格,未登录也能看到。口径是 **KV 里已有固定链接的墙数**——只有 `publish` 成功才会写 KV,生成但没上传的不算;这些墙本来就是用户主动嵌入 README 的公开图片,聚合展示不额外暴露隐私。人数取服务端返回的 `count`,网格最多展示 12 张、按更新时间从新到旧。

数据来自 `listGallery()`:`kv.list` 按 `wall:latest:v1:` 前缀分页扫键,坏值、非本功能的键(冷却键)跳过,单条读取失败不影响整页;未绑 KV、没有 `list` 方法或 list 报错时降级为 0 人。KV 的 list 是最终一致的,刚上传的墙可能几十秒后才出现。列表接口带 60 秒客户端缓存。

### 为什么图片必须由服务端生成

浏览器不提交任何素材。Worker 自己扫打赏通知、取头像、渲染 SVG;上传时图床上出现的每个字节都来自这次服务端渲染,因此不存在「谁都能往图床里塞图」的入口。代价是生成耗时 10–30 秒,且受 Worker 子请求与 CPU 预算约束(见下)。

上传前的 PNG 由浏览器把服务端返回的 SVG 画到 canvas 再导出(2libra 图床只收 JPEG / PNG / WebP,不收 SVG),浅色 / 深色各一张;这一步只发生在内存里,提交的仍然只能是这两张渲染结果。

### 存储:2libra 图床

上传调 2libra 开放 API 的 `POST /api/v1/upload/image`(multipart,字段名 `file`),鉴权用当前登录用户自己的 access_token,scope 为 `upload`。不再有独立的图床密钥:配额与计费跟着账号走 —— **每人每天 20 张免费上传、不扣金币**,返回 `image_key` / `image_url`(地址在 `r2.2libra.com/public/` 下,路径是不透明随机串)。一次发布要传浅色 + 深色两张,所以最多占用 2 张当天配额;配额用完上游回 `429 rate_limited`,页面提示「今天的上传配额用完了」,生成与下载不受影响。

Worker 会先校验提交的是不是真的 PNG(魔数)且不超过 10 MB(与图床单张上限一致),再转发。`image_key` 只写进日志便于定位,不对外暴露;2libra 图床不提供缩略图与删除地址,KV 里这两项固定为 `null`。

`image_upload` 这条金币流水只可能来自站内网页上传,**公开层(开放 API)上传不会产生它** —— 所以这条链路既不扣金币,也不会出现在金币流水统计里。

### 稳定地址:按用户名映射最新一张

图床每次上传都会生成新的文件名,所以对外只暴露自己域名下的固定地址:

```
https://2libra-dex.vhxubo.com/sponsor-wall/image/<用户名>.svg
```

上传成功后把「用户名 → 这次的新地址」写进 KV;这个地址每次请求都按用户名读出最新一条,**一个新的链接自动适配浅色/深色主题**:

1. 浏览器把服务端 SVG 分别栅格化成浅色 / 深色两张 PNG,Worker 上传图床各存一张;
2. 稳定地址把两张 PNG 读回来,内嵌成一张 SVG(两层 `<image>` + `@media (prefers-color-scheme: dark)`),浏览器按阅读器主题选一张;
3. SVG 作为 `<img>` 加载时拿不到外部资源,所以两张 PNG 必须以 `data:` URI 内嵌 —— 这也是「结合图床但只给一个链接」的关键。

客户端缓存 60 秒。Worker 先读 KV 的最新映射，再按用户名、图床地址和更新时间查 Cloudflare 边缘缓存。最终 SVG 或 PNG 在边缘可缓存 24 小时。未命中时并行拉取深浅两张图，显式主题只拉取对应 PNG。旧记录只有一张图时仍返回该图。把图片嵌到第三方图库 / 平台时，对方通常有自己的图片缓存，换图后多久刷新取决于该平台，可能要等几分钟到几小时。

### 生成链路

1. `GET /v1/me/notifications?type=get_reward&page=<n>&limit=50` 逐页翻完(5 页一批并发),按 `from_user` 聚合金币与笔数,排除自己打赏自己,按通知 `id` 去重;
2. 通知里的 `from_user.avatar_url` 就是当前头像,不再逐人查 `/v1/users/:name`(子请求因此从「页数 + 2 × 人数」降到「页数 + 人数」);
3. 头像走 2libra 头像域的 Cloudflare 图片缩放(`r2.2libra.com/cdn-cgi/image/width=<px>,format=webp,anim=false/avatars/...`,单张约 2–5 KB),内联成 data URI —— SVG 用 `<img src>` 嵌进 README 后浏览器不再加载任何外部资源;
4. 按这张墙的实际金额区间自动切档(见下),输出单文件 SVG,深浅色靠 `prefers-color-scheme` 自动切换,页脚固定为左下线上路径 + 右下更新时间;上传时再由浏览器分别导出浅/深两张 PNG 存进图床;
5. 没有可用头像的人(上游 `avatar_url` 为空,或缩放后仍超 120 KB、下载失败)画 jdenticon 默认头像:图案由用户名哈希得到,同一个人每次生成都一致,内联成 `<g>` 路径而不是 `<image>`,只多几百字节;
6. SVG 直接回给页面(预览 + 下载)。头像全部内联在 SVG 里,所以拿到响应时图片已经是完整的,前端等 `<img>` 渲染完才放开下载与上传。

生成要十几秒,页面用 `POST /api/sponsor-wall/generate/stream` 的 SSE 流显示三阶段进度:进入「扫描通知 / 加载头像 / 渲染」各推一条 `progress`,当前段转圈、已完成打勾,最后 `done` 带完整结果。一次性接口 `/generate` 原样保留给老客户端;进度流只在 `buildWall` 的三个阶段边界回调,不改生成逻辑。首帧未到时页面先按「扫描通知」进行中显示。SSE 响应头在流启动前就发出,中途失败的 `error` 事件带 `status` / `code`,页面据此复用原来的「重新授权」判断(会在流启动前刷新的令牌,轮换 cookie 随响应头带回)。

### 档位怎么切(`planTiers`)

不同用户被打赏的量级差很多,写死 ≥1000 / ≥500 这种绝对金额会让量级小的墙几乎全员同尺寸、量级大的墙高档位无人。所以档位完全由**这一墙自己的区间**算出来:

- 区间取 `[100, 最高累计打赏]`,100 是打赏下限,也是最低档的地板;
- 在区间上做**等比(对数)三等分**得到两个候选分界。不用等差,因为打赏总额天然长尾,等差会把绝大多数人压进最低一档;
- 每个分界必须比下一档地板高出 **1.5 倍**,挤不出来就直接丢掉这一档 —— 区间窄时自动退化成 2 档甚至 1 档,不会出现「105 和 100 分两档」;
- 只保留**真的有人的档**,档数决定头像尺寸:1 档全 56px、2 档 56/72、3 档 56/72/96。掉档不会把整面墙放大。

| 这张墙的金额区间(举例) | 切出来的档 |
| --- | --- |
| 全是 100 | 1 档:全 56 |
| 100 / 120 | 1 档(拉不开 1.5 倍,不硬拆) |
| 100 / 300 | 2 档:≥209 72,其余 56 |
| 100 / 250 / 500 / 1000 | 3 档:≥465 96、≥216 72、其余 56 |
| 100 / 3000(中段没人) | 2 档:≥966 72,其余 56 —— 空档不画 |
| 100 / 3000 / 30000 | 3 档:≈4482 96、≈670 72,其余 56 |

金额不足 100 的脏数据不会丢人,统一兜进最低一档(`groupByTier` 的 fallback)。

常量、算法伪代码、不变量、改法清单与坑见 [`docs/sponsor-wall-tiers.md`](docs/sponsor-wall-tiers.md)。

### 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/sponsor-wall/config` | `{ enabled, uploadEnabled, width, maxSponsors, pageUrl }`;`uploadEnabled` 与登录可用性一致(上传用用户自己的令牌) |
| `GET` | `/api/sponsor-wall/gallery` | 公开,无需登录:`{ count, walls: [{ username, thumb, stableUrl, sponsors, updatedAt }] }`;统计已上传赞助墙的人数,客户端缓存 60 秒 |
| `GET` | `/api/sponsor-wall/mine` | 需登录,返回 `{ wall: null }` 或 `{ wall: { url, thumb, darkUrl, updatedAt, sponsors, stableUrl, stablePath } }`;只按当前会话用户名查 KV,不重新生成 |
| `POST` | `/api/sponsor-wall/generate` | 无需请求体,一次性返回 `{ username, svg, sponsors, stats, avatars, updatedAt, footerUrl, ticket }`;`avatars` 是 `{ total, loaded, placeholder, reasons }`,页面据此提示有几张用了默认头像 |
| `POST` | `/api/sponsor-wall/generate/stream` | 流式版（SSE）：依次推 `progress` 事件 `{"stage":"scan"/"avatars"/"render"}`,最后 `done` 带与上条同形的结果,或 `error` 带 `{ message, code?, detail?, status }`。页面用它显示三阶段进度;会话/冷却失败仍在流启动前按普通 JSON 回 401/429 |
| `POST` | `/api/sponsor-wall/publish` | 请求体 `{ image, darkImage?, ticket }`(浅/深两张 PNG 的 base64 + 生成时签发的凭据),Worker 用登录用户的令牌传到 2libra 图床,返回图床直链、深色直链(如有)与稳定地址 |
| `GET` | `/sponsor-wall/image/<用户名>.svg` | 有深浅两张图时返回主题自适应 SVG。带 `?theme=light` 或 `?theme=dark` 时直接返回对应 PNG。旧记录只有一张图时返回该 PNG，没映射时返回 404。 |

查询自己的墙、生成与上传都需要登录,401 时前端引导重新授权;403 `insufficient_scope` 说明授权时没勾对应 scope(生成要 `read:me`,上传要 `upload`),页面同样给「重新授权」入口;当天上传配额用完时 `publish` 回 429,生成与下载不受影响。

上传要求带上生成时签发的 `ticket`(HMAC,10 分钟有效,含用户名/时间/人数)。PNG 是浏览器栅格化的,Worker 看不到像素,只能靠这张凭据确认「这个人刚真的生成过一次」,并把上传记到正确的用户名下;凭据与登录账号不一致会被拒绝。

### 部署配置

生成、下载与上传都不需要图床密钥:上传走用户自己的 2libra 令牌(登录时申请 `upload` scope)。只有稳定地址需要一步 —— 建 KV 命名空间,把 id 填进 `wrangler.jsonc` 的 `kv_namespaces` 绑定(文件里已留好注释):

```sh
npx wrangler kv namespace create SPONSOR_WALL_KV
npx wrangler deploy
```

绑定后同时用于两条链路:`用户名 → 最新图`的映射,以及头像 data URI 的 7 天缓存(重复生成几乎不再拉头像)。

不绑 KV 也能生成、下载与上传,只是拿不到 `/sponsor-wall/image/<用户名>.svg` 这个稳定地址,页面会提示改用图床直链。

### 限制与已知取舍

- **子请求预算**:单次生成约 `页数 + 人数 + 4` 次子请求。免费套餐 50 次只够小墙(约 4 页、10 人);默认 40 页 + 60 人约 104 次,仍然需要 Workers Paid(1000 次)与更长的 CPU 时间。
- **PNG 由浏览器导出**:服务端只产出 SVG。Worker 里没有 sharp,resvg-wasm 又要额外塞一份中文字体(数 MB),超出体积预算;浏览器自带字体与渲染器,导出 2 倍图更省事。PNG 固定浅色(公众号 / 知乎这类平台不吃深色),要深色请下载 SVG。
- **稳定地址缓存 1 分钟**:自己域名下最多晚 1 分钟;嵌入图片的第三方图库 / 平台可能有自己的缓存,刚换图可能还看到旧版,刷新延迟取决于该平台。
- **头像回查失败不影响出图**:查不到就退回流水快照,再失败画 jdenticon 默认头像(由用户名生成的图案)。

### 故障排查

| 现象 | 原因 |
| --- | --- |
| 页面显示「赞助墙暂未开放」 | 没配 `AUTH_SESSION_KEY`(登录不可用),`/api/sponsor-wall/config` 返回 `enabled: false` |
| 页面没有「上传成固定链接」 | 没配 `AUTH_SESSION_KEY`(`uploadEnabled: false`),下载仍可用 |
| `2libra 授权缺少上传图片的权限，请重新授权` | 登录时没申请 `upload` scope(改版前的旧会话),点「重新授权」即可 |
| `今天的上传配额用完了（每人每天 20 张），请明天再试` | 当天额度用完;生成与下载不受影响,也可以先下载 PNG 自行托管 |
| `2libra 图床暂时不可用（HTTP 5xx）` | 上游抖动;等一会儿再点上传,生成结果不会丢(不做自动重试,免得白吃配额) |
| `上传没有完成：连接中断或超时` | 请求没走完就断了(代理重置 / 网络中断 / 超过 3 分钟);错误行下面那行 `code` 是浏览器给的原始异常,`TypeError: Failed to fetch` 多为连接被掐断 |
| `图片导出失败` | 浏览器把 SVG 画到 canvas 时失败(内存不足、无痕模式的画布限制、个别浏览器的 SVG 内嵌位图限制);错误行下面那行 `code` 写明具体异常,可改下载 PNG / SVG 自行托管 |
| 稳定地址 404 | 还没上传过,或没绑 `SPONSOR_WALL_KV` |
| 上传了但提示还写着「仍指向上一版」 | 上传本身没成功:看卡片顶部的错误行(`操作太频繁了` = 同一版连点被冷却挡住,重新生成后再传即可;`上传凭据已过期` = 生成后超过 10 分钟,重新生成一次) |
| 换图后自己域名下仍看到旧图 | 稳定地址带 `max-age=60`;页面展示的地址会自动加 `?v=` 版本号绕过缓存,第三方平台上的旧图取决于它自己的缓存 |
| 图片里有人是几何图案 | 上游没给头像(`avatar_url` 为 null),或缩放后仍超过 120 KB、下载失败 —— 这些人画 jdenticon 默认头像;页面会显示「头像已内联 n/m 张」 |
| 动图头像曾经加载不出来 | 已修:缩放参数加 `anim=false` 只取第一帧(不加时动图 webp 有 200 KB–350 KB,会被体积上限丢弃) |
| 生成很慢或 500 | 子请求 / CPU 超预算,见上方「限制与已知取舍」 |

## 目录结构

```
badges.json              # 徽章数据(构建时导入)
pandora.json             # 潘多拉事件数据(构建时导入)
update_data.py           # 数据导入脚本
wrangler.jsonc           # Cloudflare Workers 部署配置(main + assets)
worker/                  # Cloudflare Worker(登录 API 与 SPA 回退)
  index.ts               # 路由:/api/auth/* 各端点(登录、徽章、进展、互动、周报),其余转静态资产
  oauth.ts               # 2libra OAuth 调用(token 交换、拉取 /me)
  authorized.ts          # 会话令牌解析:解密密文、按需刷新、统一抛 SessionAuthError
  sessionRefresh.ts      # 刷新令牌并把轮换后的 refresh_token 封回会话 cookie(单飞)
  userBadges.ts          # 通过开放 API /v1/users/:name/badges 取已获得徽章 code
  userProgress.ts        # 通过 /v1/users/:name/about 取全量个人常量并归一化为数值
  activityStats.ts       # 通过金币流水聚合打赏去向 / 发出与收到的表态(分页、分块、排序)
  report.ts              # 创作周报:通知 + 金币流水(含评论文本) + 我的帖子(正文 + 浏览与楼层)/评论 + 徽章 + 资料,按东八区切 7 天窗口
  sponsorWall/           # 赞助墙:服务端生成 SVG,上传走 2libra 图床
    routes.ts            # /api/sponsor-wall/* 路由、稳定地址、会话校验与冷却
    generate.ts          # 生成编排:扫流水 → 补头像 → 内联头像 → 渲染 SVG(三阶段边界回调进度)
    sponsors.ts          # 收到的打赏通知(`type=get_reward`)翻页聚合
    avatars.ts           # 头像走 2libra 图片缩放(动图取首帧)后内联成 data URI(带可选 KV 缓存)
    identicon.ts         # 无头像时用 jdenticon 按用户名生成默认头像(内联成 <g>,不额外发请求)
    render.ts            # 版式计算与 SVG 渲染(左下线上路径 / 右下更新时间)
    imageHost.ts         # 2libra 图床:PNG 校验 + multipart 上传
    latest.ts            # KV 里的「用户名 → 最新一张图」映射与解析
    gallery.ts           # 列出所有已上传的墙并统计人数(分页、跳过脏数据)
    paths.ts             # 用户名 → 稳定地址、KV 键前缀与反向解析
    config.ts            # 环境变量解析(仓库、分支、上限)
    types.ts             # 共享类型
  session.ts             # 会话令牌签发/校验(HMAC 签名 cookie)
  tokens.ts              # 2libra 令牌 AES-GCM 加解密与过期判断
  tsconfig.json          # worker 独立类型检查配置
.dev.vars                # 本地开发密钥(gitignore)
public/                  # favicon、manifest.webmanifest、icons/(PWA 图标)、sw.js(PWA Service Worker)
src/
  app/                   # 应用外壳:导航、页脚、路由、主题切换按钮
  components/            # 共享组件:ui/(shadcn 风格)、Pagination、Avatar(无头像时用 identicon)
  lib/                   # theme.ts(主题读写)、pwa.ts(SW 注册)、identicon.ts(jdenticon 默认头像)、userDataCache.ts(个人数据缓存:内存 + localStorage)、useOverflowTitle.ts、utils.ts
  features/auth/         # 登录业务模块
    types.ts oauth.ts    # 类型与纯函数(授权地址、state 存取、回调解析)
    AuthContext.tsx      # 会话状态 Provider(login/logout/refresh)
    AuthCallbackPage.tsx # /auth/callback 回调处理页
    components/          # 导航栏用户菜单
    *.test.ts(x)         # 单元测试与交互测试
  features/economy/      # 金币流水公共数据层(徽章详情面板与互动统计页共用)
    useActivityStats.ts  # 互动流水按账号按天缓存、分段续拉与跨段合并
    format.ts            # 金币 / 占比 / 时间跨度 / 分类标签等展示格式化
  features/badges/       # 徽章业务模块
    types.ts data.ts     # 类型与数据接入
    query.ts             # 搜索/筛选/排序/获得率解析(纯函数)
    urlState.ts          # URL 查询参数解析与序列化
    components/          # 卡片、表格视图、详情弹窗、筛选工具栏、BadgeProgressView
    progressRules.ts     # 34 枚徽章条件 → 常量 key/阈值/比较符的归一化规则与匹配
    useEarnedBadges.ts   # 已获得徽章缓存、后台校验、定时刷新与手动刷新
    useUserProgress.ts   # 全量个人常量缓存、后台校验、定时刷新与手动刷新
    reactionConfig.ts    # 温暖的人 / 观点不错的类型、表情与文案配置
    components/BreakdownSection.tsx # 互动面板外壳(登录态、授权、进度、重试)
    components/BreakdownParts.tsx   # 榜单 / 构成等展示件(用户名可点开主页)
    components/RewardBreakdown.tsx  # 慷慨解囊详情里的打赏去向面板
    components/ReactionBreakdown.tsx # 温暖的人 / 观点不错详情里的表态明细面板
    *.test.ts(x)         # 单元测试与交互测试
  features/interactions/ # 互动统计页(打赏支出 / 收到打赏 / 送出表情 / 收到表情)
    directionSummary.ts  # 总额 / 均值 / 时间跨度 / 覆盖率 / 按方向主指标的排名 / 数据截至日期(纯函数)
    useDirectionStats.ts # 复用金币流水数据层,分别派生四个方向的汇总与排名
    InteractionsPage.tsx # 页面:四个方向的概览、tab 明细、排名、构成与说明
    components/KindPieChart.tsx # 去向构成环形饼图(Recharts)与图例
    *.test.ts(x)         # 单元测试与交互测试
  features/report/       # 创作周报页(/report)
    derive.ts            # 3 天 / 7 天窗口派生:产出、帖子表现、亲密度、关系、金币、徽章(纯函数)
    wordCloud.ts         # 正文词云:窗口内帖子正文 + 金币流水评论分词、词频与字号(纯函数)
    useReport.ts         # 周报数据层:解析 SSE 进度事件;本地只镜像当天这一份(最多 24 小时),跨零点失效;regenerate 带 force=1 绕过服务端当天缓存
    export.ts            # 原始数据导出:整份 / 单数据集序列化(带窗口口径信封)、文件名安全化、Blob 下载
    prompts.ts           # 交给 AI 的指示词:6 条数据分析 + 5 条俏皮画像;支持「指示词 + 数据」一键复制
    ReportPage.tsx       # 页面:一句话概览 + 七个区块 + 交给 AI 分析 + 3/7 天切换;仅降级报告显示「重新生成」
    components/          # Charts(折线/柱状/环形/热力)、sections(区块)、Cards、PostPerformance(帖子明细与分区×日期)、RelationshipNetwork(React Flow 关系图)、WordCloud(@visx/wordcloud 正文词云)、DataExportSection(导出与指示词)
    *.test.ts(x)         # 派生口径与页面交互测试
  features/pandora/      # 潘多拉事件业务模块(结构同上,纯表格视图)
  features/sponsor-wall/ # 赞助墙页(登录后先展示已有墙，可重新生成 → 下载或上传成固定链接)
    api.ts types.ts      # 接口调用与数据形状
    download.ts          # SVG → 2 倍 PNG(浏览器 canvas 导出)与 SVG 下载
    SponsorWallPage.tsx  # 页面:生成、预览、下载、上传与稳定链接
    GallerySection.tsx   # 大家的墙:使用人数统计 + 缩略图网格(公开可见)
  features/changelog/    # 更新记录页(data.ts 为条目数据,ChangelogPage.tsx 为页面)
  test/setup.ts          # Vitest 测试环境准备
```

## 路由

| 路径 | 页面 |
| --- | --- |
| `/badges` | 徽章图鉴(首页,`/` 重定向至此) |
| `/pandoras` | 潘多拉事件(纯表格,表头排序) |
| `/interactions` | 互动统计(登录后:打赏给他人 / 他人打赏给我 / 我送出的表情 / 我收到的表情;旧路径 `/tips` 重定向至此) |
| `/report` | 创作周报(登录后:近 3 天 / 近 7 天(不含今天)的产出、正文词云、帖子表现、沟通亲密度与关系网络、粉丝、金币与徽章) |
| `/sponsor-wall` | 赞助墙(登录后展示已有墙，可重新生成、下载或上传) |
| `/gif-maker` | GIF 工具 |
| `/changelog` | 更新记录(按日期聚合的功能、修复与数据更新) |
| `/auth/callback` | OAuth 授权回跳处理(无界面内容,完成后跳回图鉴) |

未知路径一律重定向回 `/badges`。

## 更新记录与缓存刷新

- 不维护前端版本号,改用更新日期标识每次更新:页脚展示「更新于 YYYY-MM-DD」并链接到 `/changelog`,导航栏也有「更新记录」入口。
- 更新记录面向全部变更:功能、问题修复与数据更新都计入。`src/features/changelog/data.ts` 的 `CHANGELOG` 按日期从新到旧排列,字段为 `date / kind(feature·data·fix) / title / changes`;同一天的多条记录由 `CHANGELOG_DAYS` 合并为一张日期卡片,页面按「每天更新」展示。
- 有新更新时:① 在 `CHANGELOG` 顶部加一条当天日期的记录(包括只更新 `badges.json` / `pandora.json` 的数据更新);② 构建部署。`LATEST_UPDATED_AT` 自动取最新日期,SW 注册地址和外壳缓存名随之变化,浏览器会安装新 SW 并清理旧缓存,无需手改 `public/sw.js` 或 `package.json` 的 `version`。

## 查询与 URL 状态

搜索、筛选、排序、视图、页码与详情徽章 ID 全部同步到 `/badges` 的查询参数,支持刷新恢复、复制分享与浏览器前进后退;非法参数一律恢复默认值:

| 参数 | 含义 | 示例 |
| --- | --- | --- |
| `q` | 搜索词,覆盖名称/ID/获取条件/属性,多关键词空格分隔且须全部命中 | `?q=篝火 金币` |
| `level` | 等级多选,逗号分隔 | `?level=T0,T2` |
| `earned` | 登录用户的获得状态筛选,`owned / missing`,需已登录拉到已获得数据才生效 | `?earned=owned` |
| `sort` | `progress-desc / name-asc / name-desc`,默认 `progress-desc` | `?sort=name-asc` |
| `view` | `card`(默认)/ `table` | `?view=table` |
| `page` | 页码,超出范围自动回正 | `?page=2` |
| `badge` | 详情弹窗的徽章 ID | `?badge=followers` |

默认按「我的进展从高到低」排序:可量化的徽章按进度比例降序,比例相同按名称升序,无法由个人常量量化的徽章排在最后;未登录或进展未拉取到时整体退化为名称升序。排序只保留「我的进展」与「名称」两个维度,获得率不再参与排序(旧链接里的 `sort=rate-*` 会回落到默认排序)。默认每页 20 条,可选 40、60;筛选或排序变化自动回到第一页。未知徽章链接会得到明确提示。

`/pandoras` 为两级表格:接入时先按事件效果(代码/名称/文本)去重、仅保留最新一条(数值、稀有度与 tier_code 不参与,效果相同仅数值/稀有度不同的旧记录会被淘汰),同名事件合并为一级行(展示最高稀有度、tier_code 汇总),组内多于一条时点击行展开二级表查看各条事件(稀有度、tier_code、效果,按稀有度从高到低、同稀有度按数值从大到小,无数值者靠后),仅一条时直接在「事件效果」列展示、不提供展开;搜索框覆盖事件名称/事件代码/效果文本/tier_code/稀有度(代码或中文标签),多关键词空格分隔且须全部命中,输入法组合期间不上报,搜索在分组前过滤;一级行默认按组内最高稀有度从高到低(bronze < silver < gold < purple)排列,点击表头「最高稀有度」「tier_code」在升降序间切换(tier 按组内字典序最小的 tier_code 比较,跨列点击稀有度落降序、tier_code 落升序);`?q=金币雨&sort=rarity-asc` 等值支持刷新恢复,非法值恢复默认。

## 主题(浅色 / 深色)

- 首次访问跟随系统 `prefers-color-scheme`,之后通过导航栏按钮切换并持久化到 `localStorage`(键 `theme`)。
- `index.html` 内联脚本在首屏渲染前应用主题,避免深色模式闪白。
- 切换时同步 `meta[name="theme-color"]`,移动端地址栏颜色跟随主题。

## 登录(2libra OAuth 2.0)

使用 2libra 账号授权登录,`client_secret` 只存在于 Cloudflare Worker 服务端,不进前端产物;前端不保存任何令牌,localStorage 无敏感数据。服务端把 access_token / refresh_token 用 AES-GCM 加密后放进签名的 httpOnly cookie,浏览器 JS 读不到明文,也无需数据库。

全流程对齐 [开放 API v1](https://r2.2libra.com/openapi/v1/index.md):导航栏「登录」→ 前端生成随机 `state` 与 PKCE `code_verifier`(`code_challenge` 用 S256),两者存 sessionStorage → 跳转 `https://2libra.com/oauth/authorize`(申请 `read profile` 两个 scope)→ 用户确认后回跳 `/auth/callback` → 前端校验 `state` 并取出 verifier,把授权码与 verifier POST 给 Worker `/api/auth/exchange` → Worker 用 secret + verifier 换令牌、调用 `GET /api/v1/me` 拉取资料,再把令牌加密进 httpOnly 签名 cookie(HMAC-SHA256,30 天)并返回用户资料 → 跳回图鉴。v1 强制 PKCE,机密客户端也必须同时提供 `client_secret` 与 `code_verifier`。

scope 基础只需两个:`profile` 覆盖 `/v1/me`,`read` 覆盖公开读端点。`read` 是必需的 —— 个人介绍 `GET /v1/users/:userName/about` 属于 read 端点,只带 `profile` 的令牌会被判 `403 insufficient_scope`(匿名反而可读,所以少一个 scope 的表现是「匿名能看、登录后 502」)。重新授权是整体替换,两个 scope 要一起申请。

赞助墙与「收到的打赏」都读通知列表(`/v1/me/notifications`,打赏通知 `type=get_reward`),需要 `read:me`:赞助墙用 `login({ notifications: true, upload: true })`(发布时还要 `upload`),互动统计用 `login({ economy: true, notifications: true })`(流水 + 通知,一次授权两个 scope),与金币流水的 `read:economy` 互不替代。

查看「慷慨解囊」的打赏去向还要读金币流水,需要额外的 `read:economy`。这属于「能看我的每一笔金币收支」,没有混进普通登录:用户在详情里主动点「授权查看」时,`login({ economy: true })` 才会申请 `read profile read:economy`。授权前会把当前页面(含 `?badge=open_handed`)记进 sessionStorage,回跳后原样返回;缺少该 scope 时 `/api/auth/activity-stats` 返回 `403 insufficient_scope`,面板展示「授权查看」而不是报上游故障。

Worker 端点(`worker/index.ts`,同源 `/api/auth/*`):

| 端点 | 方法 | 说明 |
| --- | --- | --- |
| `/api/auth/config` | GET | 返回 `client_id` 与 `redirect_uri`;未配置 secret 时 503,前端登录按钮自动降级为「登录暂未开放」 |
| `/api/auth/exchange` | POST | 授权码 + PKCE verifier 换会话(code 单次、10 分钟有效、verifier 43～128 字符) |
| `/api/auth/session` | GET | 依据 cookie 返回当前用户及授权范围。access_token 过期时刷新并轮换 cookie。授权失效时清除 cookie 并返回 401 `reauthorization_required`。授权服务暂时不可用时返回 502 并保留 cookie 供重试 |
| `/api/auth/user-badges` | GET | 登录用户的已获得徽章 code 列表,代理 `GET /api/v1/users/:userName/badges`,无会话 401 |
| `/api/auth/user-progress` | GET | 登录用户的全量数值常量,带令牌代理 `GET /api/v1/users/:userName/about` 的 `achievement_count` + `constantsLabel`,字符串数字归一化为 number,401 时刷新令牌后重试并轮换 cookie,403 insufficient_scope 时降级匿名读公开介绍(私有介绍则 401 要求重新授权),授权链失效时清 cookie 并返回 401,无会话 401 |
| `/api/auth/activity-stats` | GET | 互动明细:`type=reward\|reward-in\|reaction-out\|reaction-in` 分别对应 `reason=send_reward\|receive_reward\|send_reaction\|get_reaction`,`emoji=heart\|link` 只统计某一类表态;一次扫描 40 页(2000 笔)并聚合帖子/评论构成、最多落点,收到类流水(`reward-in` / `reaction-in`)额外返回对手方榜单;`page`/`type`/`emoji` 非法 400,缺 `read:economy` 403 `insufficient_scope`,401 时刷新令牌后重试,无会话 401。互动统计页(`/interactions`)四个方向都用这个端点,表情侧不带 `emoji` 参数(统计全部表情) |
| `/api/auth/reward-stats` | GET | 旧路径,等价于 `activity-stats?type=reward`,保留给缓存了旧版前端(含 PWA)的浏览器 |
| `/api/auth/report` | GET | 返回近 7 天的创作周报 JSON，入队规则与 SSE 端点相同；缺少权限返回 403 `insufficient_scope`，无会话返回 401。 |
| `/api/auth/report/stream` | GET | 流式返回排队位置、生成进度和结果。只有降级报告允许带 `force=1` 重新生成。 |
| `/api/auth/logout` | POST | 清除会话 cookie |

### 已获得徽章(登录后)

登录成功后,前端调用 `/api/auth/user-badges`,Worker 以会话中的用户名请求开放 API `GET /api/v1/users/{用户名}/badges`,从 `item.badge.code` 提取已获得徽章并去重排序(不再解析用户主页 HTML)。图鉴卡片/表格/详情弹窗展示「已获得」标记,并可在工具栏按 全部/已获得/未获得 筛选(URL 参数 `earned`);未登录或拉取失败时筛选与标记自动隐藏,已有结果在刷新失败时继续保留并提供重试入口,不影响基础图鉴功能。缓存与刷新策略见下方「个人数据缓存与刷新」。

### 个人常量与进展(登录后)

开放 API 没有独立的「预览」端点:个人介绍接口 `GET /api/v1/users/{用户名}/about` 同时返回 Markdown 超集源码 `content` 和渲染素材 —— `achievement_count`(`{{KEY}}` 常量取值)、`constantsLabel`(常量中文名)、`emojiMap`(表情短码→图片)。客户端按这三份素材自行渲染即所谓的「预览」;未命中的占位符显示 `0`,未识别的 daisyUI 组件 token 需整体丢弃,且 `content` 不可当 HTML 渲染。

图鉴的「我的进展」不再展示零散常量,而是**逐枚徽章匹配**:Worker 把白名单内的全部数值常量(`value` 为 number)从 `/api/auth/user-progress` 返回,前端 `progressRules.ts` 把 34 枚徽章的获取条件归一化为「常量 key + 阈值 + 比较符」——`gte` 对应「达到 / 及以上」,`gt` 对应「超过」(整数需 `target + 1` 才达标)。例如「评论占前排(楼层前 3)超过 100」→ `top_floor_count > 100`,「累计打赏超过 5000 金币」→ `tip_out_coins > 5000`;多属性徽章取最低一项作为整体进度。随机掉落、限时活动、人工授予、历史时间点类徽章明确标记为「无法量化」,不猜测达标结果。「收藏家」按收藏他人帖子数判定,开放 API 只提供 `collected_count`(被收藏帖子数)与 `was_collected_count`(帖子被收藏次数),口径不符,同样标记为无法量化。匹配结果按徽章展示在卡片、表格的「我的进展」列与详情弹窗,并作为默认排序依据;页面上不再有汇总用的「我的进展」卡片。近似映射(如 `review_count` 对应检定数、`heart_reaction_out` 对应发出的 ❤️)在详情里给出提示。

`/api/auth/user-progress` 读的始终是**当前登录用户自己**的介绍(用户名取自会话,不接收前端传入的用户名),开放 API 也没有 `GET /v1/me/about` 这样的本人专用读端点,读本人介绍与读他人介绍共用 `GET /v1/users/:userName/about`。带令牌调用因此能读到 `is_public:false` 的私有介绍(匿名会 404);只暴露白名单 key 与中文标签,不返回介绍正文。令牌缺少 `read` scope 时该端点返回 `403 insufficient_scope`,Worker 会先降级匿名读一次公开介绍,匿名也读不到(私有介绍)才返回 401 请用户重新授权。常量是渲染素材而非账户余额接口,查金币余额请用 `GET /api/v1/me/coins/balance`。拉取失败时不展示进展、默认排序退化为名称升序,不影响图鉴浏览;旧会话缺少令牌快照或令牌密文解不开时接口直接 401,重新登录一次即可恢复。前端同时兼容旧版 Worker 下发的数字字符串常量。

### 互动明细(慷慨解囊 / 温暖的人 / 观点不错,登录后)

三枚「看行为」的徽章在详情弹窗里各带一块明细。打赏支出与表情来自金币流水(`GET /v1/me/coins/transactions`),收到的打赏改读打赏通知(`GET /v1/me/notifications?type=get_reward`),口径见下表:

| 徽章 | 面板 | 流水 reason | 口径 |
| --- | --- | --- | --- |
| 慷慨解囊 | 打赏去向 | `send_reward` | 累计打赏金币、笔数、平均每笔与时间跨度,帖子 / 评论 / 文章构成,消耗最多的落点 |
| 温暖的人 | ❤️ 送到了哪 | `send_reaction` | 只统计 ❤️:累计数量、去向构成、送出最多的地方 |
| 观点不错 | 👍 是谁给的 | `get_reaction` | 只统计 👍:累计数量、来源构成、收到最多的地方、谁给的最多 |

榜单里的帖子和评论可以点回 2libra 对应页面;只有「观点不错」(收到的表情)能拿到给表情的人,用户名可以点开对方主页(`https://2libra.com/user/{username}/about`)。

打赏支出与表情仍按 `reason` 翻金币流水(每页固定 50 条,无 `limit` 参数,T+1 落库);**收到的打赏**改读通知接口(`type=get_reward`,每页 ≤50 条),通知里直接带打赏人当前头像、帖子标题、评论摘录与落点,不用再逐人回查主页。为了避免 Workers 子请求上限,`/api/auth/activity-stats` 一次只扫描 40 页(2000 条),返回 `nextPage`;前端 `useActivityStats` 续拉后续分段,按「同 key 合并金额与笔数、重排」拼接榜单。聚合口径:

- **构成**:`relate_comment` 非空或路径带 `commentId` / `#comment` 视为评论打赏;`/rss`、`/article`、`/blog` 前缀视为文章;其余 `/post`、`/topic` 视为帖子,推断不出的归入「其他」。
- **落点**:按 `relate_path` 合并,同一帖子/评论多次打赏累加;标题优先 `relate_title`,评论附 `relate_comment` 摘录。
- **对象**:只有「收到」类流水带对手方,`get_reaction` 的 `from_user` 即给表情的人,并排除当前登录用户自己。`send_reward` / `send_reaction` 只记录帖子或评论落点,流水里没有被打赏 / 被表态的人,因此这两块面板不展示人物榜单,也不会生成「未标注对象」占位。
- **表情**:流水里的 `emoji` 可能是 unicode 字符(`❤️` / `👍`)也可能是 `:code:` 短码(`:heart:` / `:link:`),按别名表统一归类成 `heart` / `link` / `other`。面板只统计徽章对应的那一种表情(温暖的人只看 ❤️、观点不错只看收到的 👍),其他表情不进入任何统计,也不展示「表情构成」;扫到流水但一个目标表情都没识别出来时(可能是站点换了表情写法)面板会明确提示而不是显示空列表。
- **总额**:优先用个人常量(`tip_out_coins` / `heart_reaction_out` / `link_reaction_in`,与徽章口径一致),流水未扫完或尚未同步时标注「本次统计最近 N 笔,覆盖约 X% 金额 / 数量」;T+1 意味着今天及凌晨同步前的记录不在流水里。

**多页合并**:榜单只在每段内排好序,真正的前 N 必须跨段合并后再排。因此 Worker 每段每个榜单返回前 300 条(而不是展示用的前 10 条),前端合并时只做「同 key 累加」不做截断,渲染时才取前 5 —— 若合并阶段截断到前 10,同一对象分散在多段时每段都进不了前 10、合计却可能是第一,会被静默丢掉。续拉上限为 60 段(12 万笔),覆盖上万条记录的账号;到顶仍未扫完时标记 `truncated` 并在面板上说明覆盖范围,`nextPage` 不前进时也会主动停下避免死循环。中途某一段失败(例如上游限流)时保留已扫描的部分并同样标注覆盖比例,只有第一段就失败才整块报错——权限与登录态问题因此不会被部分数据掩盖。

面板只在打开该徽章详情时按需拉取,未登录展示登录入口,缺少 `read:economy` / `read:me` 时引导「授权查看」(重新授权会两个 scope 一起申请),401 引导重新登录,其余错误提供重试。数据拉取失败不影响徽章本身的条件与进展展示。缓存策略见下方「互动明细的按天缓存」。

### 互动统计页(`/interactions`)

独立页面,分四个方向统计打赏与表情互动:打赏支出与表情来自金币流水,收到的打赏来自通知接口。头部并排展示四个方向的汇总,明细按「我打赏给他人 / 他人打赏给我 / 我送出的表情 / 我收到的表情」四个 tab 切换,同一时间只渲染当前 tab 的内容:

- **头部汇总**:四个方向各一张卡片(打赏看金币合计、笔数、平均每笔;表情看次数、流水合计金币),均带时间跨度与最近一笔,下方统一标注数据截至日期。
- **我打赏给他人**(`reason=send_reward`):按金币从多到少列出前 20 个落点(帖子与评论可点回 2libra 原文),以及帖子 / 评论 / 文章 / 其他的去向构成环形饼图。
- **他人打赏给我**(通知 `type=get_reward`):列出打赏人排名(头像 + 用户名,可点开对方主页)与收到的打赏落在哪;头像直接用通知里的当前值。
- **我送出的表情**(`reason=send_reaction`):按次数从多到少列出送出最多的落点,以及帖子 / 评论 / 文章的去向构成环形饼图。
- **我收到的表情**(`reason=get_reaction`):列出谁给的表情最多(头像 + 用户名,可点开对方主页)与收到表情最多的落点。
- **数据截至**:金币流水是 T+1 落库,打赏支出与表情的今天互动当天统计不到;收到的打赏走通知是实时数据。页面固定标注「数据截至 <前一天>」,扫到上限仍未扫完时额外说明覆盖比例。

方向之间的口径不同:打赏支出与送出的表情只记录落点(帖子或评论),流水里没有被打赏 / 被表态的人,所以只有落点排名;收到的打赏与收到的表情带对手方(`from_user`,打赏缺失时退回文档里的 `reward_user`),因此能给出对方用户名。同一帖子或评论的多次互动会合并。榜单主指标随方向切换——打赏按金币排,表情按次数排,构成占比也用对应口径计算。去向构成用 Recharts 环形饼图(`components/KindPieChart.tsx`)呈现:圆环中心是构成合计,图例逐项给出笔数、金币与占比,分片配色取主题变量 `--color-chart-*`,深色模式自动换色。

页面与徽章详情共用 `features/economy` 的数据层和同一份缓存(`2libra:activity-stats:{用户名}:reward:-`),收到的打赏、送出与收到的表情分别另存 `...:reward_in:-`、`...:reaction_out:-`、`...:reaction_in:-`;同一天内不会因为「先看面板再看页面」而重复扫描流水,缓存按自然日失效,跨零点重新统计一次,也可点「刷新」强制回源。四个方向分两批拉取(打赏两个方向先跑,表情两个方向等它们落定后再拉),避免四份流水同时翻页被上游限流;表情侧单独失败时只在对应 tab 内提示重试,不影响已拿到的打赏数据。未登录展示登录入口,缺少 `read:economy` / `read:me` 时引导授权(两个 scope 一起申请),两者都只读数据。

### 创作周报(`/report`)

把「通知 + 金币流水 + 我的帖子 / 评论 + 徽章 + 资料」拼成一份周报,窗口固定为**昨天往前 7 天**(东八区,不含今天),页面可在近 3 天 / 近 7 天之间切换——切换只在前端重算,不重复请求。

为什么不含今天:金币流水是 T+1 落库,通知当天仍在累积;混进来会让同一份报告两次打开数字不一样。通知接口没有日期筛选,Worker 按 `created_at` 倒序翻页到窗口起点为止;金币流水直接用 `start_date` / `end_date` 由上游过滤。

- **概览**:一句话 `这 7 天发了 X 帖、Y 条评论,被 Z 人回应,净赚 N 金币`,配发帖 / 评论 / 总字数 / 活跃天数四个指标。
- **产出**:每日发帖与评论堆叠柱 + 收到回复折线、发帖节点环形图、7×24 创作时段热力、最长连续活跃天数(只算有发帖或评论的天)。
- **正文词云**:只用两处现成文本——帖子列表接口自带的 `content` 正文,以及金币流水里的 `relate_comment` 评论;按当前 3 / 7 天窗口分词聚合,`@visx/wordcloud` 出图,字号按出现次数,最多 60 词。中文优先用浏览器原生 `Intl.Segmenter` 分词,词典没收录的连续单字再按二元组兜底,过滤链接、表情短码、标点、纯数字与高频虚词;不支持 Segmenter 的环境退回「英文词 + 中文二元组」。**不会为了词云逐帖抓评论正文,也不读全站评论时间线**;切窗口只重算词频,不额外请求。
- **帖子表现**:只用帖子列表接口自带的两项数据——`content` 正文与 `comment_count` 回复数(含楼中楼)。每篇一行列出字数与回复数,可点开原文;汇总给出总回复 / 篇均回复 / 有回复的帖子占比 / 正文总字数,并用「分区 × 日期」矩阵交叉分析,可在回复 / 发帖两种口径间切换,颜色越深数值越高。**不统计浏览量**:它只能逐帖读详情 `views` 拿到,会让上游请求翻倍,因此整块不含浏览与顶层楼层;账号累计值与窗口差分同样不再展示。
- **沟通**:按通知里的 `from_user` 聚合互动对象,亲密度加权(回复 / @ 3 分、收藏 2 分、表态 1 分、关注 2 分、打赏 2 分 + 金额/20 上限 8 分、互关 3 分),最高分归一化为 100,分「灵魂搭子 / 常来往 / 有互动 / 点头之交」四档;双向互动 = 互关或我打赏过对方(回复的目标作者接口不返回,因此「我评论了谁」不计入)。右侧用 React Flow 画**关系网络**:自己的头像居中,其他互动对象环形分布,越亲密头像越大、连线越短越粗,点头像可打开对方主页;最多显示 10 人,节点不可拖动,支持缩放与平移。
- **关系**:新增粉丝**直接按对方的关注日期**统计——粉丝名单自带 `followed_at`,落在窗口内就算新增,名单被截断时再用 `type=follow` 通知补齐(按用户名去重);回关率用 `GET /me/follows/followers` 的 `is_following` 判定(只取前 100 人,未覆盖的显示未知),另给出当前粉丝总数。粉丝净增与我关注数变化已移除。
- **金币**:收入 / 支出 / 净收益 / 节省 / 溢价支出。节省与溢价取流水 `discount_info` 的标价与实际扣费差额(徽章属性、潘多拉修正);收支按日画正负柱(收入红、支出绿),按 reason 汇总构成,打赏支出只按内容落点汇总(流水不返回收款人,因此不再展示「打赏给谁」),另列「收到打赏」的人。
- **徽章与等级**:窗口内 `achieved_at` 落在区间里的新徽章、徽章总数、当前佩戴;等级取资料,升级次数与记录来自 `type=level_up` 通知。
- **交给 AI 分析**:原始 JSON 可整份下载 / 复制，也可按账号资料、帖子、评论、通知、金币流水、徽章、粉丝、覆盖情况分别导出；导出的是 Worker 返回的原始字段，不做派生统计，文件头自带账号、窗口与生成时间。配两组可复制的指示词——6 条「数据分析」与页面区块一一对应（复盘、节奏、内容、互动关系、金币、成长），5 条「俏皮画像」把数据变成人设卡 / 人格速写 / 游戏角色卡 / 温柔吐槽 / 一句话画像；每条都能单独复制，也能一键复制「指示词 + 完整原始数据」，贴给其它 AI 即可分析。

翻页上限(通知 20 页、流水 10 页、帖子 5 页、评论 2 页、粉丝 2 页)与单源降级都会在页面顶部的「数据覆盖提示」里如实列出,不会用部分数据冒充完整结果。

**每天按账号复用**。Worker 使用 SQLite Durable Object `REPORT_QUEUE` 按「用户名 + 上海自然日」合并任务并缓存结果（保留 48 小时）。健康报告直接复用（`X-Report-Cache: hit`），只有降级报告允许通过 `?force=1` 重新生成。前端 `localStorage` 最多镜像当天报告 24 小时。部署时 Wrangler 的 `report-queue-v1` migration 会创建队列，生产环境的周报缓存由此前的 KV 切换为 Durable Object。

**多人同时生成时先进先出**。全站最多接收 6 份未完成的周报，同时生成 1 份，同账号当天的进行中任务由多个页面共享。单份报告最多并发 3 个 2libra 请求，最多发起 45 次请求（七类数据源正常 41 次以内，不逐帖补详情）。单份任务超时为 25 秒。请求排队后由 Durable Object alarm 执行，关掉页面后任务仍可完成并缓存。

**页面显示队列和生成进度**。`GET /api/auth/report/stream` 用 SSE 返回 `queue`、`progress`、`done` 和 `error`。原 `GET /api/auth/report` JSON 接口走同一队列，供旧版 PWA 使用。

评论数据**不做全量爬取**:只读「我的评论」列表(`GET /v1/users/:userName/replies`),按时间倒序取到窗口起点为止,遇到早于窗口起点的记录立刻停止,最多 2 页(100 条);不读全站评论时间线,评论超过 100 条时顶部提示覆盖范围。楼层数不再请求 `replies`:帖子详情 `GET /v1/topics/:short_id` 自带 `extra.latest_comment_floor`(顶层楼层数,与 `replies` 的 `total` 一致,楼中楼只计回复),Worker 匿名逐帖读一次详情同时拿浏览与楼层,预算内最多 40 篇。词云另用的「评论」来自金币流水的 `relate_comment` 字段,随流水按日期区间一次抓回;帖子正文随帖子列表一次抓回。两者都是现有请求的附加字段,不新增评论抓取。正文入库截到 4000 字、流水评论截到 1000 字,只为控住缓存体积。

### 个人数据缓存与刷新

已获得徽章与个人常量共用 `src/lib/userDataCache.ts` 的缓存策略:

- **缓存**:成功响应按用户名存入内存 + `localStorage`(键 `2libra:user-badges:{用户名}` / `2libra:user-progress:{用户名}`),同用户并发请求合并;超过 24 小时的缓存不再展示。localStorage 不可用时自动降级为纯内存。
- **进入页面**:先展示缓存(即使已过旧的 5 分钟口径),再后台校验;距上次成功获取不足 30 秒不重复回源,避免路由来回切换打爆接口。因此重新进入、刷新标签页都能立即看到数据并自动跟上最新值。
- **停留期间**:每 5 分钟后台刷新一次;标签页从隐藏切回可见时也校验一次(同样受 30 秒节流约束)。后台失败静默保留现有数据,不弹错误、不闪加载态。
- **手动刷新**:图鉴页「刷新获得状态」按钮同时强制刷新徽章与进展(带 `cache: no-store`),按钮的加载/失败态覆盖两项数据;页面上的「个人数据更新于」显示最近一次成功获取时间。

两套数据只在图鉴页挂载时拉取,离开页面后不再有后台请求;重新进入即按上述策略复用缓存并校验。

### 互动明细的按天缓存

慷慨解囊、温暖的人、观点不错三块面板以及互动统计页的四个方向数据量最大(一次要扫几百到上千页流水),缓存口径与上面两套不同:

- **按账号 + 自然日**:键为 `2libra:activity-stats:{用户名}:{类型}:{表情}`(`reward:-` / `reward_in:-` / `reaction_out:heart` / `reaction_in:link`,互动统计页的表情侧是不过滤的 `reaction_out:-` / `reaction_in:-`),内存 + `localStorage` 双写。当天成功拉取过一次,之后再打开详情或页面(包括刷新标签页、重开浏览器、切到另一个标签页)直接读缓存,不再请求 Worker。
- **自然日失效**:跨零点即视为过期并重新拉取一次,而不是「距上次拉取满 24 小时」——流水是 T+1 口径,按天对齐才有意义。
- **账号隔离**:key 带用户名,切换账号或退出登录后不会读到别人的数据;两个账号在同一天各拉一次,互不影响。
- **旧数据垫底**:过期缓存仍先展示(最多保留 7 天),同时后台按天校验,成功后原地更新;后台失败静默保留旧数据,不弹错误。
- **中途失败不冻结**:统计到一半某段失败时保留已扫描部分并标注覆盖比例,这类结果仍会展示,但不记为「当天已完成」,下次打开会重扫;因 12 万笔续拉上限结束的则照常按当天缓存,避免每次打开都重扫一遍。
- **请求不跟随面板关闭而中断**:统计是分段续拉的,关掉弹窗后仍跑完并落盘,重新打开接上同一个请求(进行中的进度也会续上),避免「关一次就白扫一遍」。
- **手动刷新**仍绕过缓存强制回源,并覆盖当天的缓存。

会话为无状态签名 cookie,不依赖数据库;令牌以密文存在 cookie 中,access_token 过期(提前 30 秒)会在 `/api/auth/session` 或进展接口刷新并轮换 cookie(同一 isolate 内并发合并,上游 60 秒幂等兜底)。v1 下 access_token 有效期 1 小时、refresh_token 滑动 30 天(绝对上限 90 天),到期后需重新授权。刷新令牌失效、旧会话无令牌快照或令牌密文解不开时,接口清除会话 cookie 并返回 401,图鉴页展示「重新登录」入口,不再出现「页面显示已登录但刷新拿到 401」的状态。本地联调详见「本地开发与部署」:`.dev.vars` 写入四个键(`OAUTH_CLIENT_ID` / `OAUTH_CLIENT_SECRET` / `OAUTH_REDIRECT_URI` / `AUTH_SESSION_KEY`,gitignore 已忽略),`pnpm build && pnpm dev:worker` 后可用 `wrangler dev` 的地址访问;`pnpm dev` 的 Vite 已把 `/api/auth` 代理到 `127.0.0.1:8787`。注意 redirect_uri 须与 2libra 注册值完全一致,完整授权回跳需在注册的域名下进行(本地仅适合调试 API 与界面)。

## 部署(Cloudflare Workers)

Worker 脚本 + 静态资产部署,配置见 `wrangler.jsonc`:`main` 指向 `worker/index.ts`,`assets.directory` 指向 `dist/`(显式 `binding: ASSETS`),Worker 处理 `/api/auth/*` 与 SPA 回退,其余请求命中静态资产时直接返回。

首次部署前配置三个 secret(申请 OAuth 应用时注册回调地址 `https://2libra-dex.vhxubo.com/auth/callback`):

```sh
pnpm build
npx wrangler secret put OAUTH_CLIENT_ID
npx wrangler secret put OAUTH_CLIENT_SECRET
npx wrangler secret put AUTH_SESSION_KEY   # 任意高强度随机串,用于会话签名
npx wrangler deploy
```

未配置 secret 时站点其余功能不受影响,仅登录入口显示「登录暂未开放」。

赞助墙的**上传**用登录用户自己的 2libra 令牌(scope `upload`,每人每天 20 张、不扣金币),不需要额外密钥;稳定地址另需一个 `SPONSOR_WALL_KV` 绑定,配置方式见上方「赞助墙 → 部署配置」;不绑 KV 时页面仍可生成、下载与上传,只是没有固定链接。

## 部署(其他静态托管)

`pnpm build` 产出纯静态 `dist/`,可部署到任意静态托管,但登录依赖 Worker(`/api/auth/*`),纯静态托管下登录按钮会自动降级为不可用,其余功能不受影响。应用使用 BrowserRouter,**必须配置 SPA 路由回退**:除真实文件外,其余路径统一返回 `index.html`(200),否则刷新/直达 `/badges` 会 404。

- **Nginx**

  ```nginx
  server {
    listen 80;
    root /var/www/2libra-dex/dist;
    index index.html;
    location / {
      try_files $uri $uri/ /index.html;
    }
  }
  ```

- **Netlify**:仓库根放置 `public/_redirects`(会随构建拷入 `dist/`):

  ```
  /*    /index.html   200
  ```

- **Vercel**:`vercel.json`

  ```json
  {
    "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }]
  }
  ```

- **Caddy**:`try_files {path} /index.html`

- **GitHub Pages**:需 SPA 回退补丁(如 404 页脚本方案)或改用 HashRouter(当前未采用)。

本地验证回退:`pnpm build && pnpm preview`,直接访问 `http://localhost:4173/badges?badge=followers` 应正常打开详情弹窗。

## 无障碍与响应式

- 卡片、筛选、详情弹窗均可键盘操作,焦点态明确;弹窗由 Radix Dialog 提供焦点圈定与 Esc 关闭。
- 桌面端卡片多列自适应(2/3/4 列),移动端单列;表格视图可横向滚动;工具栏在窄屏下换行重排,文本溢出截断并保留悬停提示。
- 徽章图片懒加载,加载失败显示占位并保留可读名称。

## 版本边界

登录已完成(OAuth 2.0 + PKCE + 会话 cookie + 导航栏用户菜单),已获得徽章与个人常量进展均通过开放 API v1 获取;不包含个人收藏与管理后台。潘多拉事件当前为静态数据快照展示,不含事件效果实时解析。`content` 的完整 Markdown 超集渲染(emoji、`{{KEY}}`、daisyUI 组件 token)未实现,目前只消费其中的常量渲染素材展示进展。数据库(D1/KV)为后续规划,当前会话为无状态签名 cookie,接入时无需重构登录流程。
