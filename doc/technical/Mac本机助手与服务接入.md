# Mac 本机助手与服务接入

## 通信和安装

采用 **Chrome Native Messaging**。扩展选中官方服务时，按需让 Chrome 启动本机助手。助手使用标准输入输出收发带长度前缀的 UTF-8 JSON，通过系统 HTTPS 客户端访问所选服务。用户从扩展设置打开助手的原生窗口管理密钥。本机模式与助手互相独立。

```mermaid
sequenceDiagram
    participant U as 用户
    participant E as 划阅扩展
    participant H as Mac 本机助手
    participant K as macOS 钥匙串
    participant P as 官方 API
    U->>E: 打开某服务的密钥设置
    E->>H: 打开原生配置窗
    U->>H: 输入或替换密钥
    H->>K: 写入该服务凭据
    U->>E: 点击测试连接或发起翻译
    E->>H: 传递已授权的文本和翻译参数
    H->>K: 读取对应密钥
    H->>P: 发送官方 HTTPS 请求
    P-->>H: 返回结果或错误
    H-->>E: 返回译文或已归类错误
    E-->>U: 显示译文或可执行的提示
```

- 建议 host 标识 `com.huayue.translate`。注册当前用户的 `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.huayue.translate.json`，使用助手可执行文件的绝对路径。开发时固定已记录的扩展 ID，分发时由安装器按实际分发 ID 注册精确的 `allowed_origins`。Chrome 传入的扩展 origin 与本机允许列表核对。
- 助手提供原生设置界面和无界面消息模式。优先采用同一签名身份和同一可执行文件共享访问钥匙串的路径，G08 用设置进程写入、后台 host 读取的实机证据确认。安装和更新保持 ID、安装路径及凭据身份一致。卸载只移除自身注册和安装文件，钥匙串条目由用户选择清除。
- 握手返回协议版本、助手版本和可用操作。设置页能分辨未安装、版本不匹配、断开和无权限。用 `runtime.connectNative` 按需连接，空闲关闭；测试消息验证请求和应答按 ID 对应，断连让当前任务进入明确状态。

[Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) · [扩展 ID 与 manifest key](https://developer.chrome.com/docs/extensions/reference/manifest/key)

## 密钥和消息边界

在原生窗口本地输入 API Key，按服务独立写入 `kSecClassGenericPassword`。使用稳定的服务名和账号标识，设为不同步。用 `SecItemAdd`、`SecItemUpdate`、`SecItemCopyMatching` 和 `SecItemDelete` 完成增改查删，分别处理不存在、锁定、用户拒绝或权限错误。扩展只收到 `configured`、`missing` 或明确的错误；密钥值仅在助手处理请求所需的时间内使用。设备日志、扩展存储和验收报告不记录密钥、授权头或真实网页原文。

首版本机助手使用 macOS 文件型钥匙串。Chrome 后台读取采用禁止鉴权弹窗的兼容选项。实测在隔离钥匙串锁定时，改用 LAContext 的纯现代选项会挂起直到请求超时，兼容选项能直接返回锁定或拒绝状态。隔离钥匙串创建与测试核对入口仅编入调试版本。

跨进程动作限定为 `hello`、`credentialStatus`、`openSettings`、`testProvider`、`translate`。取消时，扩展后台断开该请求的原生消息端口，页面同时丢弃迟到结果。已经发往服务的请求可能计入服务账单。协议使用 `version`、`requestId`、`operation` 标识请求。翻译请求只包含选定服务、模型、语种和文本段。助手按服务白名单选择固定 HTTPS origin，拒绝来自页面脚本的任意 URL、头部和命令。首版协议设置 256 KiB 单消息上限，支持短读与超限早拒绝，大任务拆批。错误对象只包含归类、可重试状态和可公开的简要说明。

[Apple Keychain 添加凭据](https://developer.apple.com/documentation/security/adding-a-password-to-the-keychain) · [通用密码条目](https://developer.apple.com/documentation/security/ksecclassgenericpassword)

## 服务适配

| 服务 | 路由与鉴权 | 结果校验和产品行为 |
| --- | --- | --- |
| DeepL | 官方 `POST /v2/translate`。按账号套餐在官方 `api.deepl.com`、`api-free.deepl.com` 中选择。用 `DeepL-Auth-Key` 认证 | 多段按数组提交和接收，检查条数及非空文本。校验目标语种格式，分开记录额度、限流和鉴权错误 |
| OpenAI | 官方 `POST https://api.openai.com/v1/responses`。用户选官方模型 ID，用 Bearer 密钥 | 只要求翻译，禁用工具并设置 `store: false`。以结构化的段落 ID 和译文回收结果，无效输出保留原文 |
| Claude | 官方 `POST https://api.anthropic.com/v1/messages`。用户选官方模型 ID，用 `x-api-key` 和 `anthropic-version` | 限制输入与输出大小，用段落 ID 验证返回结果，区分截断、无效输出和鉴权错误 |
| MyMemory | 扩展后台请求公开的 `GET /get`；仅取用户确认发送的短选区 | 识别源语言，限制 500 UTF-8 字节，核对 HTTP 状态以及响应体中的业务状态和译文 |

网页文本按待翻译数据处理。OpenAI 和 Claude 只接收明确的翻译任务、必要设置和有界文本，回包按段落 ID 核验一一对应。测试连接使用自造固定句子，经实际翻译入口拿到非空、符合格式的译文才显示通过。模型不存在、超时、鉴权失败、账单或额度错误各自显示提示。对明确可重试的限流，尊重 `Retry-After` 并限制次数；云请求发生未知结果的网络错误时等待用户重试。

[DeepL 文本翻译](https://developers.deepl.com/api-reference/translate) · [DeepL 密钥与浏览器请求](https://developers.deepl.com/docs/best-practices/cors-requests) · [OpenAI Responses](https://developers.openai.com/api/reference/resources/responses/methods/create) · [Claude Messages](https://platform.claude.com/docs/en/api/messages/create) · [MyMemory 规范](https://mymemory.translated.net/doc/spec.php)

## 验收层次

协议往返、模拟服务回包、隔离环境中的真实钥匙串和真实官方 API 各自记录。真实官方请求只用用户授权的密钥和固定样句，结果归在对应服务名下。配置或额度缺失时，记录缺少的服务、已完成的模拟检查及补测步骤。
