# Chrome 扩展架构

## 工程划分

首版采用 Manifest V3，扩展用 TypeScript 和 WXT，Mac 助手用 Swift 与系统框架。G01 固定可复现构建所用版本，产物为 Chrome 可加载的扩展目录和 ZIP。目录约定为 `extension/`、`mac-helper/`、`tests/fixtures/`。扩展构建以 `extension/` 为输入，调研参考留在已忽略的 `opensource/`。

[WXT 工程文档](https://wxt.dev/guide/introduction.html)

| 模块 | 负责内容 |
| --- | --- |
| 弹窗与设置页 | 当前页控制、默认值、语言包准备、服务测试和启动 Mac 助手 |
| 内容脚本 | 读选区、抽取页面文本、在原位显示或恢复、监测滚动和动态节点 |
| Service worker | 注册右键入口，按浏览器标签页和文档标识路由，协调会话、站点授权及云服务通信 |
| 本机引擎 | 探测 Chrome Translator、按语言对创建会话、分段调用及归还结果 |
| 翻译调度 | 将翻译请求规范化、限制每批大小、校验结果，对进度、失败和取消提供同一套状态 |

## Chrome 权限和模型启动

- 扩展在 manifest 的 `host_permissions` 里声明所有 `http` 和 `https` 网站，安装时一次授予，用户不需要逐站批准。划词脚本作为 `content_scripts` 在每个页面加载，向后台查询本页的划词方式：先取单站设置，再取设置页的全局默认值，未设置时为「显示译按钮」。方式为「手动右键」时脚本不响应选区。设置变化经 `storage.onChanged` 通知已打开的页面。整页翻译脚本仍只在用户操作后由 `scripting` 注入。早期版本按站点申请可选权限并动态注册脚本，升级时清掉旧注册。用户在 Chrome 的扩展管理页把网站访问权限改成「点击时」或指定网站后，其他网站只剩右键和工具栏入口。
- `storage` 只保存非秘密设置。 `nativeMessaging` 供 Mac 助手连接使用。MyMemory 在用户启用后由后台脚本请求其固定 HTTPS 地址。官方 API 的网络连接由 Mac 助手发起。
- Chrome 桌面端通过 `Translator.availability()` 识别支持情况。需要下载时，从扩展设置的「下载语言包并试译」点击直接调用 `create()`，并监听进度。Chrome 158 真实验证设置页和扩展 Service worker 都提供 Translator。设置页负责首次下载和试译，语言包就绪后的任务由复用同一扩展 origin 的 Service worker 执行。运行时继续探测能力，遇到不提供后台接口的浏览器时提示使用扩展设置页试译。
- 目标语言统一使用 BCP 47。原文语言可自动识别并可手选覆盖。识别逻辑在 `translation/language.ts`：优先用 Chrome 本机的 `LanguageDetector`（Chrome 138 起提供，短词也给出候选排序，首次使用时 Chrome 自动下载模型），不可用或模型未就绪时退回 `chrome.i18n.detectLanguage`（只对较长文本可信）。划词的识别由后台的 `language:detect` 消息完成，不受网页权限策略影响，依次采用：选区自身置信度不低于 0.7 的候选、周围文字、网页 `lang`、选区自身置信度不低于 0.2 的候选，都不行且全为拉丁字母时按英语，否则提示手选。每一步的语言都须与选区的书写系统相符，罗马化标签（如 `ar-Latn`）按该语言本来的文字判断，因此中文网页里的英文单词不会被当成中文。Chrome 的简体语言代码用 `zh`，繁体用 `zh-Hant`，各服务的语言代码由自身规则转换。相同源目标语种直接保留原文。

[activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab) · [跨域网络请求](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests) · [Chrome Translator](https://developer.chrome.com/docs/ai/translator-api) · [扩展后台生命周期](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)

## 页面提取与结果恢复

```mermaid
flowchart TD
    A["用户启动翻译"] --> B["绑定标签页、文档和本次会话"]
    B --> C["读取选区或扫描可读段落"]
    C --> D["分配段落 ID 并按可见性排队"]
    D --> E["按引擎预算分批翻译"]
    E --> F["核对会话、段落 ID 和原文版本"]
    F --> G["写入当前页面并更新进度"]
    G --> H["滚动或新内容触发补译"]
    H --> C
    B --> I["停止、恢复原文或页面离开"]
    I --> J["取消队列并丢弃过期结果"]
```

1. 抽取按版面分块：遍历页面里的文字，每段文字归到离它最近的非行内祖先元素（按计算后的 `display` 判断），所以用 `div` 和 `span` 搭出来的网页（如 X）和用 `p`、`li` 的网页一样能翻译。导航、侧栏、页脚和按钮整体跳过。`p`、`li`、标题等语义标签之外的块要有至少 3 个词才翻译，避免把计数、日期、话题标签和链接这类界面标签译出来。排除 CSS 隐藏内容、脚本、样式、表单输入、可编辑区、代码和扩展自己的节点。块内单个换行转成词间分隔，空行（连续两个换行，或 `white-space` 保留换行时文本里的空行）视为分段：各段分别翻译，译文按原分段显示。首版整页限定顶层普通网页，受限制页面按产品文档降级。[CSS 可见性检查](https://developer.mozilla.org/en-US/docs/Web/API/Element/checkVisibility)
2. 段落用会话内稳定 ID、原文指纹和节点引用定位。双语模式附加独立的纯文本译文节点。仅译文模式做可逆的文本替换：块内第一个有内容的文本节点写入整段译文，其余文本节点清空，元素本身不增不删，恢复时逐个写回。行内链接因此失去自己的文字，这是不拼接供应商返回的 HTML 的代价。含段落分隔而首个文本节点不保留换行的块仍按双语显示。至少三个链接且链接文字占一半以上的块视为菜单或署名行，不翻译。显示方式的全局默认值存 `pageMode`，单站选择存 `page-mode:<origin>`，页面脚本启动任务时读取。
3. 用 `IntersectionObserver` 提升可见段落优先级，用去抖的 `MutationObserver` 发现新增和变化的原文，排除扩展写入引发的反馈。会话内按原文、引擎、模型和语言去重。长段按句子和引擎预算切分，结果按段落 ID 组装，校验缺失、重复和乱序。
4. 后台按文档和请求 ID 隔离任务，内容脚本检查节点是否仍挂载及原文是否匹配。关闭划词卡片、同页切换路由或恢复原文时取消在途请求，丢弃迟到结果。整页恢复保留站点更新后的原始文本和空格。[同文档导航事件](https://developer.mozilla.org/en-US/docs/Web/API/Navigation/currententrychange_event)
5. 页面脚本保留会话状态和已有译文，后台重启时可通过重新握手恢复。对于执行结果未知的按量计费请求，标记需要重试，由用户决定。暂停停止投递新批次，取消使在途结果失效。「恢复原文」同时清理译文、观察器和待处理任务。

## 调度和数据

请求由引擎、源与目标语言、会话标识和带 ID 的文本段组成，调用者先校验用户授权和作用域。各引擎按字符、UTF-8 字节或模型输入预算限流。整页初始使用每标签页最多两个在途批次，G05 用真实页面测量再调整。短选区优先；重复内容仅在当前会话缓存。首版原文和译文不落浏览历史库，日志只记录原因、耗时和计数。

统一错误涵盖 `UNSUPPORTED_PAGE`、`UNSUPPORTED_LANGUAGE`、`MODEL_NOT_READY`、`HELPER_UNAVAILABLE`、`AUTH_FAILED`、`QUOTA_EXCEEDED`、`RATE_LIMITED`、`TIMEOUT`、`INVALID_RESPONSE` 和 `CANCELLED`。可恢复的失败保留原文和已成功结果。页面及扩展界面用文本节点渲染结果，消息通道按来源、动作和参数白名单验证。

[产品验收](../product/交互与验收.md) · [Mac 本机助手](Mac本机助手与服务接入.md) · [开发计划](../plan/开发计划.md)
