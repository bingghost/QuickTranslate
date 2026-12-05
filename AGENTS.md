# 快译项目约定

开发前先读 [文档索引](doc/README.md) 和 [任务队列](doc/plan/开发计划.md)。项目名为「快译」。默认翻译走 Chrome 本机引擎，用户的官方 API 密钥由 Mac 助手在 macOS 钥匙串管理。

## 目录

| 目录 | 用途 |
| --- | --- |
| `extension/` | Chrome Manifest V3 扩展，使用 WXT 和 TypeScript。入口在 `entrypoints/` |
| `mac-helper/` | Swift Package Manager 工程，使用 Xcode 选中的 Swift 工具链 |
| `tests/` | 本项目的自动检查和 `tests/fixtures/` 网页验收样例 |
| `scripts/` | 开发工具命令 |
| `doc/` | 产品、技术、开发计划和验收证据 |
| `opensource/` | 本机调研参考，Git 忽略，也应排除于扩展产物 |

## 开发环境

在项目根目录执行。Node 版本见 `.nvmrc`，使用 nvm 时可先运行 `nvm use`。npm 依赖按 `package-lock.json` 安装。Mac 端需要已选中的 Xcode 工具链，使用 `xcode-select -p`、`swift --version` 和 `xcrun --find sourcekit-lsp` 查看环境。浏览器测试默认使用本机 Google Chrome，可用 `CHROME_PATH` 指定另一份 Chrome 二进制。

| 命令 | 用法 |
| --- | --- |
| `npm ci` | 按锁文件安装依赖并生成 WXT 类型 |
| `npm run dev` | 监听源码并生成开发版。在 `chrome://extensions` 开启开发者模式，点「加载已解压的扩展程序」，选 `extension/.output/chrome-mv3-dev/`。结束监听按 Ctrl+C |
| `npm run check` | 一键跑完日常检查，包括 TypeScript、MV3 生产构建、Swift 编译及测试、隔离 Chrome 实装及两种语言的跨文件导航测试 |
| `npm run check:all` | 一键跑全部自动检查，含日常检查、公开网页和离线回归、隔离钥匙串、真实 MyMemory、发布包构建和实装。需要联网，运行期间会打开测试助手窗口 |
| `npm run check:local` | 用新 Chrome 配置真实下载英中语言包，实测整页翻译和显示模式，再阻断网络并重启，实测后台翻译新句。首次下载需要联网 |
| `npm run check:regression` | 先跑 `npm run check`，再用新 Chrome 配置实测 NASA 新闻和 MDN 文档、停止并重启后台，以及断网翻译。需要联网下载本机语言包和访问两张公开网页 |
| `npm run check:site` | 用临时扩展副本及预授予的本地站点权限，复验站点隔离、重启保存和注销自动注入 |
| `npm run check:site:prompt` | 用原始扩展和可见临时 Chrome 配置复验原生可选权限。如 Chrome 弹出权限窗口，选择允许测试站点 |
| `npm run check:native:window` | 以临时 Chrome 配置注册并握手，在隔离钥匙串中验证原生窗保存、替换、删除密钥和锁定提示。结束后清理测试注册和临时钥匙串 |
| `npm run check:mymemory` | 用隔离扩展发送固定样句到真实 MyMemory，复验短句响应和整页限制 |
| `npm run build` | 生成可加载目录 `extension/.output/chrome-mv3/` |
| `npm run zip` | 构建并生成带版本号的扩展 ZIP，位于 `extension/.output/` |
| `npm run build:swift` | 构建 Mac 助手工程。开发时可用 `swift run --package-path mac-helper HuaYueHelper --settings` 打开设置窗口 |
| `npm run release:build` | 将扩展和带安装、卸载命令的 Mac 助手打包，输出到 `release/<版本>/`，并生成 `SHA256SUMS` |
| `npm run release:check` | 校验并实装已构建的两个 ZIP，走通本机翻译、助手窗口、重装和卸载。需要联网准备语言包 |
| `npm run release:official` | 用发布包和本机已安装的助手检查三家的密钥配置状态。加 `-- --send` 和可用模型参数可执行真实官方翻译，详见 [待确认事项](doc/plan/待确认.md) |
| `npm test` | 仅运行测试，Chrome 用例读取已有的生产构建产物。平时优先用 `npm run check` |
| `git status --short --branch` | 查看本地分支和文件变动。项目初始分支为 `main` |

Chrome 冒烟检查使用 Puppeteer 在临时配置中安装产物并检查实际工具栏操作，断开后清理临时浏览器配置。默认开发和本机构建使用扩展 ID `mbdmafljahihjiniobcpdccfjkodikjm`，由配置中的公钥保持稳定。开发版和本机构建版属于同一扩展 ID，在同一 Chrome 配置中切换时重新加载对应目录即可。商店发布时另外核对分发 ID。

本地调试看[源码调试步骤](doc/product/首版安装与使用.md#从源码调试)。改完源码等待 WXT 构建，必要时在扩展管理页重载，从页面调试内容脚本前再刷新被测网页。

开发时可用 `node scripts/native-host.mjs install --helper "$(swift build --package-path mac-helper --show-bin-path)/HuaYueHelper"` 注册已经构建好的 Mac 助手。用同样的参数将 `install` 改为 `uninstall` 可以注销。测试可用 `--chrome-dir` 指定隔离的 Chrome 数据目录。

## 查定义和引用

终端命令 `npm run nav -- <def|refs> <文件> <行> <列>`。输入相对项目根目录的路径和从 1 开始的行、列，列按 UTF-16 计算。输出是 `文件:行:列`，定位到符号后可继续查调用。TypeScript 使用项目的编译器语言服务实时解析，Swift 使用 Xcode 自带的 SourceKit-LSP，并等待项目索引准备好。

```sh
npm run nav -- def extension/wxt.config.ts 2 10
npm run nav -- refs extension/product.ts 3 15
npm run nav -- def mac-helper/Sources/HuaYueHelper/main.swift 38 23
npm run nav -- refs mac-helper/Sources/HuaYueHelper/Bootstrap.swift 2 18
```

在 VS Code 中可用自带的 TypeScript 支持，Swift 可用官方 Swift 扩展。选择工作区的 TypeScript 版本后，用 F12 跳定义、Shift+F12 看引用。Swift 也可以用 Xcode 打开 `mac-helper/Package.swift`。命令行检查和 IDE 都以磁盘上的项目源码为基础。

## 变更和验证

- 以[开发计划](doc/plan/开发计划.md)跟进任务。完成一项后补真实检查、用例和结果。修改了扩展或助手时，完成前运行 `npm run check`。功能实测按对应任务记录。
- 提交授权按本项目约定处理。收到「提交代码」指令时，先检查 `git remote -v` 和当前分支上游，有对应远程就提交并推送，再核对本地与远端 SHA。
- 保护 API 密钥及网页原文。测试用自造文本和测试凭据。真实密钥只由 Mac 助手的原生界面配置并落钥匙串，仓库、输出和扩展存储不放密钥。增设授权或引擎时同步更新产品与技术文档。
- 保留 `opensource/` 排除规则，依赖、构建产物和个人环境文件按 `.gitignore` 处理。每次审阅变更先确认工作树范围。
