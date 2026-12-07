<p align="center">
  <img src="extension/public/icon/128.png" width="88" alt="QuickTranslate icon: a vermilion rounded tile with two white bars, one for the original and one for the translation">
</p>

<h1 align="center">QuickTranslate (快译)</h1>

<p align="center">
  A Chrome extension that translates selected text and shows whole pages in two languages<br>
  It uses Chrome's on-device model by default, so text stays on your computer. You can also use your own DeepL, OpenAI or Claude API key
</p>

<p align="center">
  <a href="README.md">简体中文</a> | English
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#translation-engines">Engines</a> ·
  <a href="#build">Build</a> ·
  <a href="#package">Package</a> ·
  <a href="#install">Install</a> ·
  <a href="doc/README.md">Docs (Chinese)</a>
</p>

<table>
  <tr>
    <th width="50%">Selection translation</th>
    <th width="50%">Whole page, bilingual</th>
  </tr>
  <tr>
    <td valign="top"><img src="doc/images/selection.png" alt="A card with the Chinese translation appears below a selected English paragraph"></td>
    <td valign="top"><img src="doc/images/page.png" alt="Each English post has a line of Chinese translation below it"></td>
  </tr>
</table>

> Version 0.1.0, developed and tested on macOS with Chrome. It is not in the Chrome Web Store yet, so you build it from source and load it yourself. The extension's interface is in Chinese; this page gives each label in Chinese with its meaning.

## Features

- **Selection translation.** Select text, right-click and choose 「翻译选中文字」 (Translate selection). A card with the translation appears next to the selection, and you can copy it. A 「译」 button also appears after you select text, and clicking it translates. This works on every website once the extension is installed, with no per-site approval. Choose the selection mode, 「手动右键」 (right-click only), 「显示译按钮」 (show a button) or 「选中即译」 (translate on select), for all sites on the settings page, or pick a different one for a single site in the popup.
- **Whole-page translation.** Click 「翻译此页」 (Translate this page) in the toolbar popup. Each translation follows its original paragraph. You can switch between 「双语对照」 (bilingual) and 「仅译文」 (translation only), pause, retry, or choose 「恢复原文」 (Restore original). The display mode is remembered per site, and its default is chosen on the settings page. Content you scroll to is translated as it comes into view.
- **Target language and engine** are chosen in the toolbar popup for the current tab. The defaults are set on the settings page.

## Translation engines

| Engine | What it needs | Where the text goes |
| --- | --- | --- |
| Chrome on-device translation (default) | Chrome 138 or later. A language pack is downloaded the first time a language pair is used; after that it works offline | Stays on your computer |
| DeepL, OpenAI, Claude | Your own API key and the Mac helper | Sent to the service you chose and billed to your account |
| MyMemory | Turned on separately on the settings page | Sent to the public MyMemory API. Short text only |

```mermaid
flowchart LR
  page["Selection or paragraph on a page"] --> ext["QuickTranslate extension"]
  ext -->|default| local["Chrome on-device model"]
  ext -->|your own API key| helper["Mac helper"]
  helper --> keychain[("macOS Keychain")]
  helper --> cloud["DeepL / OpenAI / Claude"]
  ext -->|short text, optional| memory["MyMemory"]
```

When you use your own API key, you type it into the Mac helper's native window and it is saved in the macOS login keychain. The extension can only learn whether a service is configured. It cannot read the key, and no key is kept in the repository or in extension storage. Before any text is sent to a cloud service, you confirm that service on the settings page.

## Requirements

- macOS. The Mac helper is built for Apple silicon only. You do not need the helper if you only use Chrome's on-device translation.
- Google Chrome 138 or later.
- Node.js, at the version in `.nvmrc` (22.22.2 at least).
- Xcode with its Swift toolchain, to build the Mac helper.

```sh
git clone https://github.com/bingghost/QuickTranslate.git
cd QuickTranslate
nvm use        # optional: switch to the Node version in .nvmrc
npm ci
```

## Build

```sh
npm run build        # production build of the extension, in extension/.output/chrome-mv3/
npm run build:swift  # build the Mac helper
npm run dev          # watch the source while developing, in extension/.output/chrome-mv3-dev/
```

`npm run check` runs the type check, the extension build, the Swift build and tests, and tests that load the extension in an isolated Chrome. All commands are listed in [AGENTS.md](AGENTS.md) (Chinese).

## Package

```sh
npm run zip            # the extension ZIP only, in extension/.output/
npm run release:build  # the extension and the Mac helper together
```

`npm run release:build` writes to `release/<version>/`:

| File | Purpose |
| --- | --- |
| `huayue-0.1.0-chrome.zip` | The Chrome extension |
| `huayue-0.1.0-mac-arm64.zip` | The Mac helper, with 「安装.command」 (install) and 「卸载.command」 (uninstall) |
| `SHA256SUMS` | Checksums. Run `shasum -a 256 -c SHA256SUMS` in that directory to verify |

The helper package is ad-hoc signed, which suits installing it on your own computer.

## Install

### Install the extension

1. Run `npm run build`, or unzip the Chrome ZIP above.
2. Open `chrome://extensions` in Chrome and turn on Developer mode in the top right.
3. Click "Load unpacked" and choose `extension/.output/chrome-mv3/` (or the unzipped directory that contains `manifest.json`). If the file picker does not show `.output`, press `⌘⇧G` and type the path.
4. Pin 「快译」 to the toolbar from the extensions menu.
5. Click the toolbar icon, then 「设置」 (Settings), and run a local test translation. The first run downloads a language pack. Once you see a translation, the extension is ready to use on web pages.

When you develop with `npm run dev`, load `extension/.output/chrome-mv3-dev/` and keep the command running.

### Use your own API key

1. Unzip `huayue-0.1.0-mac-arm64.zip` and open 「安装.command」. The helper is installed to `~/Applications/快译本机助手.app` and registered as a Chrome native messaging host for the current user.
2. On the extension's settings page click 「打开 Mac 本机助手」 (Open the Mac helper), choose a service, enter your API key and save it.
3. Back on the settings page, confirm that text may be sent to that service. Choose your plan for DeepL, or enter a model your account can use for OpenAI and Claude, then click 「测试连接」 (Test connection).
4. Switch the engine to that service in the toolbar popup. Translating a whole page sends several requests, and the cost depends on the service you chose.

<details>
<summary>Debugging the helper from source: register the built executable without packaging</summary>

```sh
npm run build:swift
node scripts/native-host.mjs install --helper "$(swift build --package-path mac-helper --show-bin-path)/HuaYueHelper"
```

Replace `install` with `uninstall` to remove the registration.

</details>

### Uninstall

1. To remove a key, first click 「删除密钥」 (Delete key) for that service in the Mac helper.
2. Run 「卸载.command」 from the helper package.
3. Remove 「快译」 at `chrome://extensions`.

## Directories

| Directory | Contents |
| --- | --- |
| `extension/` | The Chrome Manifest V3 extension, built with WXT and TypeScript |
| `mac-helper/` | The Mac helper, a Swift package |
| `tests/` | Automated checks and sample pages |
| `scripts/` | Development commands for packaging, registering the helper and so on |
| `doc/` | Product, technical and planning documents, in Chinese. The index is [doc/README.md](doc/README.md) |

For more detail, see the [installation and usage guide](doc/product/首版安装与使用.md), the [extension architecture](doc/technical/Chrome扩展架构.md) and the [Mac helper and service integration](doc/technical/Mac本机助手与服务接入.md). These documents are in Chinese.

## Known limitations

- The helper supports macOS on Apple silicon only. On other platforms only Chrome's on-device translation and MyMemory are available.
- The extension is not in the Chrome Web Store and must be loaded in Developer mode.
- The extension's interface is available in Chinese only.
- The language pairs available for on-device translation depend on the language packs Chrome provides.
- The repository does not have a license file yet.
