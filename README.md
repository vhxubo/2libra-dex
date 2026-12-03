# 2Libra 图鉴

2Libra 徽章图鉴:浏览已采集的徽章数据,支持搜索、筛选、排序、分页与详情分享;「潘多拉事件」页以纯表格展示已采集的事件记录,支持按稀有度与 tier_code 排序;内置数据来源页(`/sources`)与浅色/深色主题切换;支持使用 2libra 账号 OAuth 登录(Cloudflare Worker 代理授权码交换并签发会话),登录后自动标记已获得的徽章并可按获得状态筛选。站点包含徽章图鉴、潘多拉事件与数据来源三个页面。

> 数据说明:徽章数据来自对 2Libra 徽章卡片的公开页面采集(见根目录 `top/*.html` 与 `extract_badges.py`),当前 34 条记录;潘多拉事件数据来自社区收集贴([forum-function/nRdljKG](https://2libra.com/post/forum-function/nRdljKG))与其公开通知接口,当前 29 条采集记录,内容完全重复的仅保留最新一条,页面展示 21 条。本站不宣称是完整官方图鉴,也不推断稀有度名称、获取有效期或当前可获取状态。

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

## 数据更新

`badges.json` 是唯一的数据源,构建时直接导入(`src/features/badges/data.ts`),没有第二份数据。文件结构为 `{ meta: { badgeCount, updatedAt }, badges: [...] }`,`meta.badgeCount` 为采集到的唯一徽章数,`meta.updatedAt` 为脚本生成日期(YYYY-MM-DD),图鉴页头部展示为"数据更新于":

1. 将新的徽章卡片页面快照存入 `top/*.html`;
2. 运行 `python3 extract_badges.py`,脚本会解析、跨用户合并去重、按"等级 + 获得率 + ID"排序并覆盖写回根目录 `badges.json`;
3. 重新构建部署即可,页面与测试均从该 JSON 读取。

字段含义保持采集时的定义:`id / name / icon / level(T0–T3) / rate(采集到的获得率,%) / condition(获取条件) / attrType(佩戴属性·描述) / attr(属性文本)`。由于采集到的获得率不准确,页面(卡片、详情、表格)不展示该数值,排序也不再使用;`rate` 仅作为采集原值保留在数据中。`attrType` 同样不在徽章信息中展示,也不再提供筛选(工具栏、GIF 选择弹窗与 URL 参数均已移除),仅作为采集字段保留;页面只展示 `attr` 属性文本。

### PWA 与离线缓存

- `public/manifest.webmanifest`:应用名、短名、`start_url: /`、`display: standalone`、主题/背景色与四组图标(192/512、maskable、apple-touch)。`index.html` 链接 manifest 与 iOS 元信息,浏览器可"安装到桌面/主屏幕"。
- `public/icons/`:由 `favicon.svg` 生成的 PNG 图标;`icon-maskable-512.png` 为纯蓝底 + 安全区内图形,适配 Android 自适应图标。
- `public/sw.js`:一个 Service Worker 同时负责 PWA 外壳与图标缓存。
  - 应用外壳:install 预缓存 `/`、`index.html`、manifest 与图标(单个失败不阻断安装);导航请求 network-first,离线回退缓存的 `index.html`,SPA 子路由可直接打开;`/assets/**`、`/icons/**`、favicon 与 manifest 走 cache-first。
  - 图标:图标托管在 2libra 的 R2(`https://r2.2libra.com/badge/...`,小图标在 `svg/` 子目录),只增不改,因此上游 `r2.2libra.com/badge/**` 与同源兜底代理 `/api/badge-icon` 走 cache-first、命中不回源;只缓存成功响应,新增图标当日即可用。
  - API(`/api/**`,图标代理除外)与非同源请求一律放行,不缓存会话等动态数据;其他缓存前缀不触碰。
  - 缓存名 `badge-icons-v1` / `2libra-shell-v1`,`activate` 清理同前缀旧版本;改策略时递增版本号即可整体失效。
- `src/lib/pwa.ts`:`registerPwa()` 在 `load` 之后注册 SW,不支持或注册失败时静默降级。`src/main.tsx` 调用。
- 首次在线访问后,再次打开(含刷新、重开标签页、离线)可从 Cache Storage 命中外壳与已访问过的资源;GIF 生成时 `fetchIconBlob` 的直连请求同样被图标缓存命中。

### 潘多拉事件数据

`pandora.json` 是潘多拉事件页的唯一数据源,同样构建时导入(`src/features/pandora/data.ts`),文件结构为 `{ meta: { eventCount }, events: [...] }`,每条事件保留 `id / payload / created_at`,`payload` 内含 `rarity(bronze·silver·gold·purple) / tier_code / event_code / event_name / event_title / rolled_value(可为 null)`。数据按 `created_at` 从新到旧存放,页面不展示时间列,`created_at` 仅作同稀有度/同 tier_code 内的排序回退;`message` 字段与 `event_name：event_title` 重复,接入时丢弃。

数据出处为社区收集贴 [【💰】潘多拉事件收集贴](https://2libra.com/post/forum-function/nRdljKG)(帖内含按稀有度排序的去重事件表,与本站 bronze < silver < gold < purple 的高低序一致)。旧采集用的 `GET /api/notifications/list?type=pandora` 已不在开放 API 中;v1 对应接口为 `GET https://2libra.com/api/v1/me/notifications?type=pandora`(需 `read:me` scope 与 Bearer 令牌,仅能读当前用户)。

## 目录结构

```
badges.json              # 徽章唯一数据源(采集脚本输出,构建时导入)
pandora.json             # 潘多拉事件唯一数据源(采集输出,构建时导入)
extract_badges.py        # 采集解析脚本
top/                     # 采集的原始页面快照(gitignore)
wrangler.jsonc           # Cloudflare Workers 部署配置(main + assets)
worker/                  # Cloudflare Worker(登录 API 与 SPA 回退)
  index.ts               # 路由:/api/auth/* 五个端点,其余转静态资产
  oauth.ts               # 2libra OAuth 调用(token 交换、拉取 /me)
  userBadges.ts          # 通过开放 API /v1/users/:name/badges 取已获得徽章 code
  userProgress.ts        # 通过 /v1/users/:name/about 取全量个人常量并归一化为数值
  session.ts             # 会话令牌签发/校验(HMAC 签名 cookie)
  tokens.ts              # 2libra 令牌 AES-GCM 加解密与过期判断
  tsconfig.json          # worker 独立类型检查配置
.dev.vars                # 本地开发密钥(gitignore)
public/                  # favicon、manifest.webmanifest、icons/(PWA 图标)、sw.js(PWA Service Worker)
src/
  app/                   # 应用外壳:导航、页脚、路由、主题切换按钮
  components/            # 共享组件:ui/(shadcn 风格)、Pagination
  lib/                   # theme.ts(主题读写)、pwa.ts(SW 注册)、useOverflowTitle.ts、utils.ts
  features/auth/         # 登录业务模块
    types.ts oauth.ts    # 类型与纯函数(授权地址、state 存取、回调解析)
    AuthContext.tsx      # 会话状态 Provider(login/logout/refresh)
    AuthCallbackPage.tsx # /auth/callback 回调处理页
    components/          # 导航栏用户菜单
    *.test.ts(x)         # 单元测试与交互测试
  features/badges/       # 徽章业务模块
    types.ts data.ts     # 类型与数据接入
    query.ts             # 搜索/筛选/排序/获得率解析(纯函数)
    urlState.ts          # URL 查询参数解析与序列化
    components/          # 卡片、表格视图、详情弹窗、筛选工具栏、BadgeProgressView
    progressRules.ts     # 34 枚徽章条件 → 常量 key/阈值/比较符的归一化规则与匹配
    userDataCache.ts     # 个人数据缓存(内存 + localStorage)公共逻辑
    useEarnedBadges.ts   # 已获得徽章缓存、后台校验、定时刷新与手动刷新
    useUserProgress.ts   # 全量个人常量缓存、后台校验、定时刷新与手动刷新
    *.test.ts(x)         # 单元测试与交互测试
  features/pandora/      # 潘多拉事件业务模块(结构同上,纯表格视图)
  features/sources/      # 数据来源页
  test/setup.ts          # Vitest 测试环境准备
```

## 路由

| 路径 | 页面 |
| --- | --- |
| `/badges` | 徽章图鉴(首页,`/` 重定向至此) |
| `/pandoras` | 潘多拉事件(纯表格,表头排序) |
| `/sources` | 数据来源(徽章图鉴页头入口进入) |
| `/auth/callback` | OAuth 授权回跳处理(无界面内容,完成后跳回图鉴) |

未知路径一律重定向回 `/badges`。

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

`/pandoras` 为两级表格:接入时先对内容完全一致(payload 各字段)的重复记录去重、仅保留最新一条,同名事件合并为一级行(展示最高稀有度、tier_code 汇总),组内多于一条时点击行展开二级表查看各条事件(稀有度、tier_code、效果,时间从新到旧),仅一条时直接在「事件效果」列展示、不提供展开;搜索框覆盖事件名称/事件代码/效果文本/tier_code/稀有度(代码或中文标签),多关键词空格分隔且须全部命中,输入法组合期间不上报,搜索在分组前过滤;一级行默认按组内最高稀有度从高到低(bronze < silver < gold < purple)排列,点击表头「最高稀有度」「tier_code」在升降序间切换(tier 按组内字典序最小的 tier_code 比较,跨列点击稀有度落降序、tier_code 落升序);`?q=金币雨&sort=rarity-asc` 等值支持刷新恢复,非法值恢复默认。

## 主题(浅色 / 深色)

- 首次访问跟随系统 `prefers-color-scheme`,之后通过导航栏按钮切换并持久化到 `localStorage`(键 `theme`)。
- `index.html` 内联脚本在首屏渲染前应用主题,避免深色模式闪白。
- 切换时同步 `meta[name="theme-color"]`,移动端地址栏颜色跟随主题。

## 数据来源页

`/sources` 展示采集时参考的公开用户页面:2Libra 管理员与金币排行榜 Top 10,均链接到对应的用户介绍页,数据维护在 `src/features/sources/data.ts`。

## 登录(2libra OAuth 2.0)

使用 2libra 账号授权登录,`client_secret` 只存在于 Cloudflare Worker 服务端,不进前端产物;前端不保存任何令牌,localStorage 无敏感数据。服务端把 access_token / refresh_token 用 AES-GCM 加密后放进签名的 httpOnly cookie,浏览器 JS 读不到明文,也无需数据库。

全流程对齐 [开放 API v1](https://r2.2libra.com/openapi/v1/index.md):导航栏「登录」→ 前端生成随机 `state` 与 PKCE `code_verifier`(`code_challenge` 用 S256),两者存 sessionStorage → 跳转 `https://2libra.com/oauth/authorize`(申请 `read profile` 两个 scope)→ 用户确认后回跳 `/auth/callback` → 前端校验 `state` 并取出 verifier,把授权码与 verifier POST 给 Worker `/api/auth/exchange` → Worker 用 secret + verifier 换令牌、调用 `GET /api/v1/me` 拉取资料,再把令牌加密进 httpOnly 签名 cookie(HMAC-SHA256,30 天)并返回用户资料 → 跳回图鉴。v1 强制 PKCE,机密客户端也必须同时提供 `client_secret` 与 `code_verifier`。

scope 只需两个:`profile` 覆盖 `/v1/me`,`read` 覆盖公开读端点。`read` 是必需的 —— 个人介绍 `GET /v1/users/:userName/about` 属于 read 端点,只带 `profile` 的令牌会被判 `403 insufficient_scope`(匿名反而可读,所以少一个 scope 的表现是「匿名能看、登录后 502」)。重新授权是整体替换,两个 scope 要一起申请。

Worker 端点(`worker/index.ts`,同源 `/api/auth/*`):

| 端点 | 方法 | 说明 |
| --- | --- | --- |
| `/api/auth/config` | GET | 返回 `client_id` 与 `redirect_uri`;未配置 secret 时 503,前端登录按钮自动降级为「登录暂未开放」 |
| `/api/auth/exchange` | POST | 授权码 + PKCE verifier 换会话(code 单次、10 分钟有效、verifier 43～128 字符) |
| `/api/auth/session` | GET | 依据 cookie 返回当前用户；access_token 过期时提前刷新并轮换 cookie，授权链失效时清 cookie 并返回 401 |
| `/api/auth/user-badges` | GET | 登录用户的已获得徽章 code 列表,代理 `GET /api/v1/users/:userName/badges`,无会话 401 |
| `/api/auth/user-progress` | GET | 登录用户的全量数值常量,带令牌代理 `GET /api/v1/users/:userName/about` 的 `achievement_count` + `constantsLabel`,字符串数字归一化为 number,401 时刷新令牌后重试并轮换 cookie,403 insufficient_scope 时降级匿名读公开介绍(私有介绍则 401 要求重新授权),授权链失效时清 cookie 并返回 401,无会话 401 |
| `/api/auth/logout` | POST | 清除会话 cookie |

### 已获得徽章(登录后)

登录成功后,前端调用 `/api/auth/user-badges`,Worker 以会话中的用户名请求开放 API `GET /api/v1/users/{用户名}/badges`,从 `item.badge.code` 提取已获得徽章并去重排序(不再解析用户主页 HTML)。图鉴卡片/表格/详情弹窗展示「已获得」标记,并可在工具栏按 全部/已获得/未获得 筛选(URL 参数 `earned`);未登录或拉取失败时筛选与标记自动隐藏,已有结果在刷新失败时继续保留并提供重试入口,不影响基础图鉴功能。缓存与刷新策略见下方「个人数据缓存与刷新」。

### 个人常量与进展(登录后)

开放 API 没有独立的「预览」端点:个人介绍接口 `GET /api/v1/users/{用户名}/about` 同时返回 Markdown 超集源码 `content` 和渲染素材 —— `achievement_count`(`{{KEY}}` 常量取值)、`constantsLabel`(常量中文名)、`emojiMap`(表情短码→图片)。客户端按这三份素材自行渲染即所谓的「预览」;未命中的占位符显示 `0`,未识别的 daisyUI 组件 token 需整体丢弃,且 `content` 不可当 HTML 渲染。

图鉴的「我的进展」不再展示零散常量,而是**逐枚徽章匹配**:Worker 把白名单内的全部数值常量(`value` 为 number)从 `/api/auth/user-progress` 返回,前端 `progressRules.ts` 把 34 枚徽章的获取条件归一化为「常量 key + 阈值 + 比较符」——`gte` 对应「达到 / 及以上」,`gt` 对应「超过」(整数需 `target + 1` 才达标)。例如「评论占前排(楼层前 3)超过 100」→ `top_floor_count > 100`,「累计打赏超过 5000 金币」→ `tip_out_coins > 5000`;多属性徽章取最低一项作为整体进度。随机掉落、限时活动、人工授予、历史时间点类徽章明确标记为「无法量化」,不猜测达标结果。「收藏家」按收藏他人帖子数判定,开放 API 只提供 `collected_count`(被收藏帖子数)与 `was_collected_count`(帖子被收藏次数),口径不符,同样标记为无法量化。匹配结果按徽章展示在卡片、表格的「我的进展」列与详情弹窗,并作为默认排序依据;页面上不再有汇总用的「我的进展」卡片。近似映射(如 `review_count` 对应检定数、`heart_reaction_out` 对应发出的 ❤️)在详情里给出提示。

`/api/auth/user-progress` 读的始终是**当前登录用户自己**的介绍(用户名取自会话,不接收前端传入的用户名),开放 API 也没有 `GET /v1/me/about` 这样的本人专用读端点,读本人介绍与读他人介绍共用 `GET /v1/users/:userName/about`。带令牌调用因此能读到 `is_public:false` 的私有介绍(匿名会 404);只暴露白名单 key 与中文标签,不返回介绍正文。令牌缺少 `read` scope 时该端点返回 `403 insufficient_scope`,Worker 会先降级匿名读一次公开介绍,匿名也读不到(私有介绍)才返回 401 请用户重新授权。常量是渲染素材而非账户余额接口,查金币余额请用 `GET /api/v1/me/coins/balance`。拉取失败时不展示进展、默认排序退化为名称升序,不影响图鉴浏览;旧会话缺少令牌快照或令牌密文解不开时接口直接 401,重新登录一次即可恢复。前端同时兼容旧版 Worker 下发的数字字符串常量。

### 个人数据缓存与刷新

已获得徽章与个人常量共用 `src/features/badges/userDataCache.ts` 的缓存策略:

- **缓存**:成功响应按用户名存入内存 + `localStorage`(键 `2libra:user-badges:{用户名}` / `2libra:user-progress:{用户名}`),同用户并发请求合并;超过 24 小时的缓存不再展示。localStorage 不可用时自动降级为纯内存。
- **进入页面**:先展示缓存(即使已过旧的 5 分钟口径),再后台校验;距上次成功获取不足 30 秒不重复回源,避免路由来回切换打爆接口。因此重新进入、刷新标签页都能立即看到数据并自动跟上最新值。
- **停留期间**:每 5 分钟后台刷新一次;标签页从隐藏切回可见时也校验一次(同样受 30 秒节流约束)。后台失败静默保留现有数据,不弹错误、不闪加载态。
- **手动刷新**:图鉴页「刷新获得状态」按钮同时强制刷新徽章与进展(带 `cache: no-store`),按钮的加载/失败态覆盖两项数据;页面上的「个人数据更新于」显示最近一次成功获取时间。

两套数据只在图鉴页挂载时拉取,离开页面后不再有后台请求;重新进入即按上述策略复用缓存并校验。

会话为无状态签名 cookie,不依赖数据库;令牌以密文存在 cookie 中,access_token 过期(提前 30 秒)会在 `/api/auth/session` 或进展接口刷新并轮换 cookie(同一 isolate 内并发合并,上游 60 秒幂等兜底)。v1 下 access_token 有效期 1 小时、refresh_token 滑动 30 天(绝对上限 90 天),到期后需重新授权。刷新令牌失效、旧会话无令牌快照或令牌密文解不开时,接口清除会话 cookie 并返回 401,图鉴页展示「重新登录」入口,不再出现「页面显示已登录但刷新拿到 401」的状态。本地联调:`.dev.vars` 写入三个键(`OAUTH_CLIENT_ID` / `OAUTH_CLIENT_SECRET` / `AUTH_SESSION_KEY`,gitignore 已忽略),`pnpm build && pnpm dev:worker` 后用 `wrangler dev` 的地址访问;`pnpm dev` 的 Vite 已把 `/api/auth` 代理到 `127.0.0.1:8787`。注意 redirect_uri 须与 2libra 注册值完全一致,完整授权回跳需在注册的域名下进行(本地仅适合调试 API 与界面)。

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

登录已完成(OAuth 2.0 + PKCE + 会话 cookie + 导航栏用户菜单),已获得徽章与个人常量进展均通过开放 API v1 获取;不包含个人收藏、管理后台与自动采集。潘多拉事件当前为静态数据快照展示,不含事件效果实时解析。`content` 的完整 Markdown 超集渲染(emoji、`{{KEY}}`、daisyUI 组件 token)未实现,目前只消费其中的常量渲染素材展示进展。数据库(D1/KV)为后续规划,当前会话为无状态签名 cookie,接入时无需重构登录流程。
