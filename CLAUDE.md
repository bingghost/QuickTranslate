# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

项目约定、完整命令表、代码导航和提交规则都在 AGENTS.md，下面只补充它没有写的内容。

@AGENTS.md

## 跑单个测试

Chrome 用例读取 `extension/.output/chrome-mv3/` 里的生产构建，不读源码。改了扩展后先 `npm run build`，否则测到的是旧产物。

```sh
npm run build && node --test tests/selection.test.mjs            # 单个文件
node --test --test-name-pattern '划词' tests/selection.test.mjs   # 按用例名筛选
swift test --package-path mac-helper --filter DeepLTests         # Swift 单个测试类
npm run typecheck                                                # 只做类型检查
```

- `tests/*.test.mjs` 属于 `npm test`，不联网。`tests/*.live.mjs` 需要联网或真实 Chrome 语言包，由各自的 `check:*` 命令运行。`site-access.live.mjs` 是例外，它也在 `npm test` 里。
- 同一个 live 文件靠环境变量切换场景：`HUAYUE_PUBLIC_REGRESSION`、`HUAYUE_RELEASE_TEST`、`HUAYUE_NATIVE_WINDOW`。对应关系见 `package.json` 的 scripts。
- 当前分支是 `master`，AGENTS.md 里写的初始分支 `main` 已过时。
- 在真实网站上手动复验时，无头 Chrome 的默认 UA 会被 X 这类站点拒绝（403），需要把 UA 里的 `HeadlessChrome` 换成 `Chrome`。复验脚本用完即删，不进仓库。
- 浏览器用例的通用做法是把构建产物复制到临时目录，再改写副本的 `manifest.json` 和 service worker 包，注入假的 `connectNative` 和确定性的翻译结果。新增用例沿用这个做法，不在生产代码里加测试钩子。

## 命名

产品中文名是「快译」，早期叫「划阅」。代码里的标识符没有跟着改：npm 包名 `huayue`、Swift 包 `HuaYueHelper`、原生消息 host `com.huayue.translate`、环境变量前缀 `HUAYUE_`、ZIP 名 `huayue-<版本>`。这些是稳定标识，改名会影响已注册的 host 和钥匙串条目。显示名只在 `extension/product.ts` 一处定义，版本号取自根 `package.json`。

## 架构

两个进程：Chrome 扩展负责界面、页面处理和本机翻译，Mac 助手只在用户选了 DeepL、OpenAI 或 Claude 时由 Chrome 按需启动。设计细节见 `doc/technical/Chrome扩展架构.md` 和 `doc/technical/Mac本机助手与服务接入.md`。

### 扩展（`extension/`）

- `entrypoints/background.ts` 是唯一的消息中枢。所有翻译请求（`local:translate`、`translation:run`）都经它按引擎分发：`local` 走 `translation/local.ts` 的 Chrome Translator，三家官方服务走 `translation/native-helper.ts`，`mymemory` 由后台直接 `fetch`。它对每条消息校验发送方、动作和参数。来自扩展页面的特权消息（`native:request`、`page:control`、`selection:set-site-mode`）要求 `sender.url` 属于扩展自身 origin。
- `entrypoints/selection.ts` 和 `entrypoints/page.ts` 是 WXT 的 unlisted script。`selection.js` 由 `wxt.config.ts` 手写的 `content_scripts` 注入所有 http(s) 页面，`page.js` 只在用户操作后由后台用 `scripting.executeScript` 注入。后台按 `documentId` 给两者发消息。两者都用 `globalThis` 上的标记防止重复安装。划词卡片在 `selection.ts`，整页翻译的 `PageJob`（分批、并发、滚动补译、暂停和恢复）在 `page.ts`，DOM 抽取和写回在 `translation/page-content.ts`。
- 整页翻译按版面找段落，不按标签白名单：`page-content.ts` 的 `findBlocks()` 把每个文本节点归到最近的非行内祖先（看计算后的 `display`），再用 `skipped` 选择器和 `worthTranslating()` 滤掉按钮、计数、话题标签、链接这类噪声。块内的空行拆成段落分别送翻，译文用 `paragraphBreak` 拼回；不含词的片段（如纯链接）不送翻，原样显示。至少三个链接且链接文字过半的块是菜单或署名行，整块不翻译。「仅译文」把整段译文写进块内第一个文本节点并清空其余文本节点（`texts`、`originals`、`applied` 三个数组一一对应），不增删元素。改抽取规则时同步更新 `tests/selection.test.mjs` 里的整页样例。
- 扩展重载后，已打开页面里的旧脚本还在运行，此时同步调用 `browser.runtime.*` 会抛 `Extension context invalidated`。两个页面脚本在调用前用 `translation/extension-context.ts` 的 `extensionAlive()` 检查，`page.ts` 发现失效后走 `retire()` 撤掉译文并退出。新增的页面端扩展调用都要过这个检查。
- 弹窗和设置页共用 `extension/ui.css` 的色板和控件样式（浅色、深色各一套），页面自己的 `style.css` 只写布局。划词卡片在 Shadow DOM 里，样式内联在 `selection.ts`，颜色要手动与 `ui.css` 保持一致。设置页按区块拆成 `options/` 下的几个模块，`main.ts` 只负责引入。
- 扩展在 manifest 里声明了所有 http(s) 网站的主机权限，没有逐站授权。划词方式有全局默认值（`storage.local` 的 `selectionMode`，未设置时是「显示译按钮」）和单站覆盖（`site-mode:<origin>`），`translation/settings.ts` 的 `getSiteMode()` 先取单站再取全局。整页显示方式用同一套办法：`pageMode`、`page-mode:<origin>` 和 `getPageMode()`。划词脚本在每个页面都加载，模式为「手动右键」时不响应选区。
- 取消按 `documentId:requestId` 登记 `AbortController`。页面端同时用会话和原文指纹丢弃迟到结果。
- 存储分工：`storage.local` 存默认引擎、目标语言、划词方式（全局和单站）和各服务的同意状态及模型；`storage.session` 存每个标签页的临时偏好和划词转交到设置页的文本。受限页面上的选中文本用一次性 token 经 `storage.session` 交给设置页，不放进 URL。
- 发送给云服务前必须有用户同意。`translation/provider-settings.ts` 的 `allowedProvider()` 在未同意时返回空，后台据此回 `PROVIDER_CONSENT_REQUIRED`。错误码到中文提示的映射也集中在这个文件的 `providerError()`。

### Mac 助手（`mac-helper/`）

同一个可执行文件有三种启动方式，入口在 `main.swift`：Chrome 传入扩展 origin 时进入 `NativeHost` 消息循环；`--settings` 或以 `.app` 运行时打开原生密钥窗口；无参数时打印版本。

- `NativeHost.swift` 实现 4 字节小端长度前缀加 JSON 的帧协议，单条上限 256 KiB。它核对 origin 是否等于写死的开发扩展 ID，并要求先 `hello` 再执行其他操作。
- 协议两端必须一起改：操作名、协议版本和回包字段在 `NativeHost.swift` 与 `extension/translation/native-helper.ts` 各有一份，扩展 ID 在 `NativeHost.allowedOrigin`、`wxt.config.ts` 的公钥和测试里各有一份。
- `CredentialStore.swift` 读写钥匙串，扩展只能拿到是否已配置。`OfficialTranslation.swift` 按服务选固定 HTTPS 地址，各服务的请求构造在 `DeepLRequest`、`OpenAIRequest`、`ClaudeRequest`，OpenAI 和 Claude 的按段落 ID 回收结果在 `StructuredTranslation.swift`。
- 隔离钥匙串的创建和核对入口（`--create-test-keychain`、`--test-credential-digest`、`HUAYUE_TEST_KEYCHAIN`）只编入 DEBUG 构建。

### 脚本和发布

`scripts/native-host.mjs` 注册和注销原生消息 host，`scripts/build-release.mjs` 产出 `release/<版本>/`，`scripts/install-helper.sh` 是随发布包分发的安装和卸载命令，`scripts/code-nav.mjs` 是 `npm run nav` 的实现。

## 其他

- 根目录的 `README.md`（中文，默认展示）和 `README.en.md` 内容一一对应，改一份时同步另一份。扩展界面只有中文，英文版里的界面文案保留中文并在括号里给英文。
- `doc/plan/开发计划.md` 记录 G01–G14 各任务的状态和验收证据，改动功能后在对应任务下补记录。
- 需要用户本人提供官方账户才能完成的验收记在 `doc/plan/待确认.md`。真实官方 API 请求会计费，没有用户明确要求不要加 `--send` 运行 `npm run release:official`。
