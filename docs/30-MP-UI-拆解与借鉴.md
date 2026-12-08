# MoviePilot UI 拆解 × stashtool 可借鉴清单

> 复盘对象：`jxxghp/MoviePilot-Frontend` @ `3d3d4c1`（2026-12-07），本地 `/tmp/mpf`。
> 结论先行：**值得抄的不是"长什么样"，是它的令牌层、导航契约、表单契约、状态恢复和 PWA 策略。**
> 视觉已经定稿（§9），这份文档管的是骨架和工程约束。

## 1. 设计系统：三层令牌

| 层 | MP 的做法 | 文件 |
|---|---|---|
| 原始色 | Vuetify theme 只出 `primary/success/warning/info/error` + `background/surface` | `src/plugins/vuetify/theme.ts` |
| 语义令牌 | `--mp-bg / --mp-surface / --mp-fg / --mp-border / --mp-ring / --mp-muted-fg / --mp-faint / --mp-on-media / --mp-media-scrim` 等，全部**RGB 三元组**（`--mp-bg-rgb: 242,242,247`）以便任何透明度叠加 | `src/styles/tokens.scss` |
| 语义染色（tonal） | 每个语义色派生 `--mp-X-soft / --mp-X-border / --mp-X-fg` 三件套，用 `color-mix(in oklab, …)` 按明度自适应；统一覆盖 `v-btn--variant-tonal`、`v-chip` | `src/styles/_semantic-tonal.scss` |

**可借鉴的三点**

1. **RGB 三元组Token**：`rgb(var(--mp-fg-rgb) / .72)` 这种写法让"半透明前景/边框"无需再造变量。我们现在的 `rgba(160,128,105,.18)` 是硬编码，加暗色就得逐处改。
2. **`--mp-on-media` 不随主题反转**：压在封面图上的文字单独一套令牌 + 渐变压暗层（`--mp-media-scrim` 三段 stop）。Stash 的封面/剧照场景完全同构，应该照搬。
3. **焦点环用 `color-mix` 算出来**，而不是写死 rgba：`--mp-ring: color-mix(in oklab, rgb(var(--v-theme-primary)) 68%, transparent)`——换主题色不用改 6 处。

**我们已经有的**：`--gold-50..900` 色阶 + 语义色 `--ok/--warn/--bad`。**缺的**：`--surface/--fg/--border/--ring/--on-media` 这层语义映射（现在组件直接吃 `--gold-*`）。

## 2. 布局与导航：菜单是数据，不是 DOM

- 导航由 `getNavMenus(t)` 返回数组：`{title, icon, iconColor, to, header, footer, permission, feature, tabs}`（`src/router/i18n-menu.ts`，390 行）。**改导航=改数组**。
- `header` 决定分组（`menu.start` / `menu.discovery` / `menu.manage`…），`footer: true` 的项额外进"快捷区"。
- 每个 nav 项可带 `tabs`——**页面级二级导航声明在菜单里**，由 `useDynamicHeaderTab` 在 AppBar 渲染（`src/composables/useDynamicHeaderTab.ts`，224 行；AppBar 预留 `dynamicTabHeight = 2.75rem`）。
- 菜单项带 `permission` / `feature` 双门禁，`filterItemsByPermission` 在前端过滤。
- 响应式：`display.mdAndDown` 时汉堡 + 覆盖导航（`DefaultLayout.vue:505`），`themeLayout === 'horizontal'` 时侧栏改顶部横排（`:92`）。

**我们可以抄的**：把 `App.vue` 里写死的三组 nav 抽成 `admin-ui/src/nav.js` 导出数组（现在是内联 `NAV` computed，加页面要改模板）；nav 项加 `enabled` 字段接 `FEATURES` 状态，未接入的功能置灰而不是直接隐藏。
→ **后续演进**：nav 已改为由 `routes.meta.js` 派生；没有路由的功能不进侧栏。见 `docs/40-核心与前端契约.md`。

## 3. 表单与配置：两个契约

1. **设置卡** `components/system/CollapsibleSettingCard.vue`：图标（tonal 头像）+ 标题 + 副标题 + `status` 插槽 + 折叠箭头，`collapsed` 默认 true 且由使用方持久化。
   → 我们的设置页现在是"一个大卡片 + 平铺字段"，分组一多就长。可以改成**每分组一张可折叠卡**，折叠态记忆。
2. **小屏表单** `styles/_responsive-input.scss`：≤某断点时，每个配置项变 **`grid-template-columns: minmax(0,1fr) minmax(7rem, 42%)`**——左边标签+说明、右边控件，`min-block-size: 4.5rem` 保证行高统一。
   → **已抄**（`style.css` ≤640 段，实测 390px：标签 x=27、控件 x=215、同一行、控件宽 148）。

## 4. 状态恢复（刷新/切后台不丢现场）

`src/plugins/stateRestore.ts`：sessionStorage 存 `path/search/hash + timestamp`（1 小时过期）；`useStateRestore` 另存 tab 选择、滚动位置。
→ 我们现在的 `current` 是内存 ref，**刷新就回仪表盘**。应存 `current + settingsGroup + scrollY` 到 sessionStorage（约 30 行，`App.vue` + `Settings.vue`）。

## 5. PWA / 离线

- `vite-plugin-pwa` + `workbox`（`src/service-worker.ts`，489 行）。
- 缓存键带版本：`CACHE_VERSION = ${appVersion}-${buildTime}`，激活时 `cleanupOutdatedCaches()` + 删旧版本 cache。
- **`/api/v1/**` 一律 `NetworkOnly` + `cache: no-store`**——数据绝不进缓存。
- app-shell 用 `StaleWhileRevalidate`，静态资源 `CacheFirst` + 过期上限。
- 自带缓存面板：postMessage `CACHE_SIZE_UPDATE` / `CLEANUP_CACHES` / `GET_CACHE_INFO`。
- `manifest.webmanifest` + 192/512 图标 + `theme-color`。

→ 我们已做：manifest、两档图标（金棕木箱，PIL 生成）、`theme-color`、Apple meta 全套。
→ 还没做：Service Worker。做的话**必须照 MP 的规矩**：`/admin/api/**` NetworkOnly，静态资源带版本号 cache；否则会拿旧 admin 跟新后端打架（本项目踩过"改了前端不生效"的坑，容量小但更容易踩）。

## 6. 性能与加载

- 设置页按 tab **`defineAsyncComponent` 拆包**，并用 `visitedTabs` 记住"已访问才挂载"（`src/pages/setting.vue:12-41`）——重型面板不会一次性下载/挂载。
- 插件/模块目录 `useModuleCatalog` 懒加载，未加载完不渲染相关菜单。
- 骨架屏 + `VSkeletonLoader` 而非白屏。

→ 我们的设置页只有一个表单组件，暂不需要拆包；但**功能页（注入脚本/AVDB）落地时必须照这个模式**：`router.js` 的 `COMPONENTS` 里用 `defineAsyncComponent`，别把 9.6k 行脚本编辑器打进首屏。

## 7. 细节清单（低成本、影响大）

| 细节 | MP 做法 | 我们 |
|---|---|---|
| iOS 输入框聚焦不缩放 | 小屏输入统一 16px（`responsiveInputNames.ts` + CSS） | 已抄（≤640 输入 16px） |
| 点击高亮 | `-webkit-tap-highlight-color: transparent` | 已抄 |
| 触控目标 | 44px 行高 | 已抄（≤640 侧栏项 12px 内边距、按钮 40px） |
| 刘海/底部安全区 | `env(safe-area-inset-*)` | 已抄（顶栏 top、内容 bottom） |
| 100vh 抖动 | `100dvh` | 已抄（侧栏） |
| 卡片层级 | 边框 + 极轻阴影，不用重投影 | 已抄 |
| 状态胶囊 | tonal 底 + 深色字，语义色不参与品牌化 | 已抄 |

## 8. 借鉴优先级（附落地位置）

> 状态：P0 三项、P1 三项、P2 的 SW 与门禁**已落地**（见 `docs/00` §9.2 / §9.3 与 git 记录）；下表保留原始评估以便回溯。

| 优先级 | 事项 | 落点 | 估工作量 |
|---|---|---|---|
| **P0** | 语义令牌层（`--surface/--fg/--border/--ring/--on-media`） | `admin-ui/src/style.css` `:root` + 组件替换裸色值 | 1 轮 |
| **P0** | 状态恢复（页面 + 设置分组 + 滚动） | `composables/useStateRestore.js` + `App.vue` | ~30 行 |
| **P0** | nav 数据化 + 未接入功能置灰 | `admin-ui/src/nav.js`（照 `i18n-menu.ts`） | 小 |
| P1 | 明暗双主题（`data-theme` + 令牌，不动组件） | `style.css` + 主题切换按钮 | 1 轮 |
| P1 | 设置卡可折叠（CollapsibleSettingCard 风格） + 折叠态记忆 | `pages/Settings.vue` | 中 |
| P1 | 未保存变更保护（切页/切 tab 提示） | `SettingsForm.vue` + `App.vue` | 小 |
| P2 | Service Worker（app-shell 缓存 + 更新提示；API NetworkOnly） | `vite-plugin-pwa` | 中 |
| P2 | 权限/功能门禁（nav 项 `feature` 过滤） | `nav.js` + `FEATURES` | 小 |
| P2 | 插件页容器契约（`AppPage.vue` / `AppPageSettings.vue` 那种"一页 + 一设置页"） | 未来注入脚本/AVDB 页 | 中 |

## 9. 明确不抄

| 不抄 | 理由 |
|---|---|
| Vuetify 全家桶 | 组件库版本绑定 + 首屏体积；我们的表单/卡片用 200 行 CSS 就够 |
| `src/native/**`（原生套壳通道） | 我们只有网页端 |
| vue-i18n 三语 | 自用工具，中文即可（要加时再加） |
| Module Federation 插件体系 | 过重；但要参考它"功能=页面+设置页"的契约 |
| 玻璃材质 `_glass-v3.scss` | 依赖壁纸/模糊合成，与"金棕平面"调性冲突，除非做暗色主题再议 |
