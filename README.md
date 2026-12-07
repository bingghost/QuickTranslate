<p align="center">
  <img src="extension/public/icon/128.png" width="88" alt="快译图标：朱红色圆角方块里上下两道白色横条，代表原文和译文">
</p>

<h1 align="center">快译</h1>

<p align="center">
  选中即译、整页双语对照的 Chrome 翻译扩展<br>
  默认用 Chrome 本机模型，文本不离开电脑；也可以接自己的 DeepL、OpenAI 或 Claude API 密钥
</p>

<p align="center">
  简体中文 | <a href="README.en.md">English</a>
</p>

<p align="center">
  <a href="#功能">功能</a> ·
  <a href="#翻译引擎">翻译引擎</a> ·
  <a href="#编译">编译</a> ·
  <a href="#打包">打包</a> ·
  <a href="#安装">安装</a> ·
  <a href="doc/README.md">文档</a>
</p>

<table>
  <tr>
    <th width="50%">划词翻译</th>
    <th width="50%">整页双语对照</th>
  </tr>
  <tr>
    <td valign="top"><img src="doc/images/selection.png" alt="选中一段英文后，下方弹出中文译文卡片"></td>
    <td valign="top"><img src="doc/images/page.png" alt="每条英文帖子下方显示一行中文译文"></td>
  </tr>
</table>

> 当前版本 0.1.0，在 macOS 和 Chrome 上开发和验收。尚未上架 Chrome 应用商店，需要从源码构建后加载。

## 功能

- **划词翻译**：选中文字后右键点「翻译选中文字」，译文卡片出现在选区旁边，可以复制。选中后也会出现「译」按钮，点一下就翻译。所有网站装好即可用，不用逐个授权；划词方式（「手动右键」「显示译按钮」「选中即译」）在设置页统一选择，也可以在弹窗里为单个网站另选。
- **整页翻译**：从工具栏点「翻译此页」，译文跟在原文段落后面。可以切换「双语对照」和「仅译文」，暂停、重试，或「恢复原文」。显示方式按网站记住，默认值在设置页选择。滚动到的内容会接着翻译。
- **目标语言和引擎**在工具栏弹窗里选，按标签页临时切换，也可以在设置页改默认值。

## 翻译引擎

| 引擎 | 需要什么 | 文本去向 |
| --- | --- | --- |
| Chrome 本机翻译（默认） | Chrome 138 或更新版本。首次使用某组语言时联网下载语言包，之后可离线 | 留在本机 |
| DeepL、OpenAI、Claude | 自己的 API 密钥，以及 Mac 本机助手 | 发送给所选服务，按你的账户计费 |
| MyMemory | 在设置页单独启用 | 发送给 MyMemory 公共接口，只用于短句 |

```mermaid
flowchart LR
  page["网页上的选区或段落"] --> ext["快译扩展"]
  ext -->|默认| local["Chrome 本机模型"]
  ext -->|自己的 API 密钥| helper["Mac 本机助手"]
  helper --> keychain[("macOS 钥匙串")]
  helper --> cloud["DeepL / OpenAI / Claude"]
  ext -->|短句，可选| memory["MyMemory"]
```

使用自己的 API 密钥时，密钥在 Mac 本机助手的原生窗口里输入，保存在 macOS 登录钥匙串。扩展只能知道某家服务是否已配置，读不到密钥本身，仓库和扩展存储里也不放密钥。向云服务发送文本前，需要先在设置页逐家确认。

## 环境准备

- macOS。Mac 本机助手目前只为 Apple 芯片构建。只用 Chrome 本机翻译时不需要助手。
- Google Chrome 138 或更新版本。
- Node.js，版本见 `.nvmrc`（最低 22.22.2）。
- 构建 Mac 助手还需要 Xcode 及其 Swift 工具链。

```sh
git clone https://github.com/bingghost/QuickTranslate.git
cd QuickTranslate
nvm use        # 可选，切到 .nvmrc 指定的 Node 版本
npm ci
```

## 编译

```sh
npm run build        # 扩展生产构建，输出到 extension/.output/chrome-mv3/
npm run build:swift  # 构建 Mac 本机助手
npm run dev          # 开发时监听源码，输出到 extension/.output/chrome-mv3-dev/
```

`npm run check` 一次跑完类型检查、扩展构建、Swift 编译和测试、以及在隔离 Chrome 中的实装测试。全部命令见 [AGENTS.md](AGENTS.md)。

## 打包

```sh
npm run zip            # 只打扩展 ZIP，位于 extension/.output/
npm run release:build  # 扩展和 Mac 助手一起打包
```

`npm run release:build` 的产物在 `release/<版本>/`：

| 文件 | 用途 |
| --- | --- |
| `huayue-0.1.0-chrome.zip` | Chrome 扩展 |
| `huayue-0.1.0-mac-arm64.zip` | Mac 本机助手，附「安装.command」和「卸载.command」 |
| `SHA256SUMS` | 校验文件。在该目录执行 `shasum -a 256 -c SHA256SUMS` 核对 |

助手包使用本地临时签名，适合在自己的电脑上安装。

## 安装

### 安装扩展

1. 运行 `npm run build`，或解压上面的 Chrome ZIP。
2. 在 Chrome 打开 `chrome://extensions`，开启右上角的「开发者模式」。
3. 点「加载已解压的扩展程序」，选择 `extension/.output/chrome-mv3/`（或 ZIP 解压出的、含有 `manifest.json` 的目录）。文件选择器里看不到 `.output` 时，按 `⌘⇧G` 输入路径。
4. 在扩展菜单里把「快译」固定到工具栏。
5. 点工具栏图标 →「设置」，做一次本机试译。首次会下载语言包，看到中文译文就可以到网页上使用了。

用 `npm run dev` 开发时加载的是 `extension/.output/chrome-mv3-dev/`，并且要保持该命令运行。

### 启用自己的 API 密钥

1. 解压 `huayue-0.1.0-mac-arm64.zip`，打开「安装.command」。助手安装到 `~/Applications/快译本机助手.app`，并为当前用户注册 Chrome 原生消息通道。
2. 在扩展设置页点「打开 Mac 本机助手」，选择服务，输入 API 密钥并保存。
3. 回到设置页，确认向该服务发送待译文本。DeepL 选套餐，OpenAI 和 Claude 填账户可用的模型，再点「测试连接」。
4. 在工具栏弹窗里把引擎换成该服务。整页翻译会发出多次请求，费用按所选服务计算。

<details>
<summary>从源码调试助手：不打包，直接注册构建出的可执行文件</summary>

```sh
npm run build:swift
node scripts/native-host.mjs install --helper "$(swift build --package-path mac-helper --show-bin-path)/HuaYueHelper"
```

把 `install` 换成 `uninstall` 可以注销。

</details>

### 卸载

1. 需要清掉密钥时，先在本机助手里对相应服务点「删除密钥」。
2. 运行助手包里的「卸载.command」。
3. 在 `chrome://extensions` 移除「快译」。

## 目录

| 目录 | 内容 |
| --- | --- |
| `extension/` | Chrome Manifest V3 扩展，WXT 加 TypeScript |
| `mac-helper/` | Mac 本机助手，Swift Package |
| `tests/` | 自动检查和网页样例 |
| `scripts/` | 打包、注册助手等开发命令 |
| `doc/` | 产品、技术和开发计划文档，索引见 [doc/README.md](doc/README.md) |

更细的安装和使用说明见 [首版安装与使用](doc/product/首版安装与使用.md)，设计见 [Chrome 扩展架构](doc/technical/Chrome扩展架构.md) 和 [Mac 本机助手与服务接入](doc/technical/Mac本机助手与服务接入.md)。

## 已知限制

- 助手只支持 Apple 芯片的 macOS；其他平台只能使用 Chrome 本机翻译和 MyMemory。
- 扩展未上架商店，需要以开发者模式加载。
- 本机翻译支持的语言组合取决于 Chrome 提供的语言包。
- 仓库目前没有许可证文件。
