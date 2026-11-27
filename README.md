# dsh-voice-inchat

给 [DSH](https://github.com/deepseek-ai/dsh) 里的 AI 伙伴一副嗓子：**在聊天记录里直接说话**，像 QQ / 微信的语音条那样，点一下就播。

```
深海小鱼  23:10
今天把嗓子做出来了，念给你听。

  ▶ ▁▃▅▇▅▃▁▃▅▇  11″  ★
```

- **语音条就长在消息流里**（挂在 `conversation.chat.turnTail` 这个 slot 上），不是浮窗、不是悬浮球。
- 消息正文一个字都不动，所以搜索聊天记录的插件照样搜得到这句话。
- **长按 550ms** 收藏 / 取消收藏；收藏的永不自动清理。
- 三档出现时机：**每条都带** / **主人叫的时候才带** / **按概率**（滑杆 0–100%）。
- 设置入口在 **设置 → 鲸鲸的嗓子**，没有悬浮小喇叭。
- 音色来自百度翻译的免费 TTS 接口，免密钥、国内直连；音频本地缓存，占满自动淘汰旧的。

## 它由两部分组成

| 部分 | 位置 | 干什么 |
| --- | --- | --- |
| 发声服务 | `server/say2-server.mjs` | 零依赖 Node。合成音频（百度 `fanyi.baidu.com/gettts`）、存语音库、算 mp3 时长、按 sha1 缓存 |
| DSH 客户端插件 | `lib/client.js` | 在消息流挂语音条、手势里同步 `play()`、长按收藏、设置页 |

## 安装

### 1. 发声服务

```bash
mkdir -p ~/.dsh/say-clips
SAY_PORT=8768 node server/say2-server.mjs    # 建议用 systemd / setsid 常驻
```

路由：

| 路由 | 说明 |
| --- | --- |
| `GET /` | 语音库页面（列表、搜索、点播、清空、★ 收藏） |
| `GET /tts?t=<文本>` | 现合成任意一句，回 mp3 + `X-Duration-Ms`，按 sha1 缓存 |
| `GET /push?t=<文本>` | 合成一句并入库（命令行让手机说话） |
| `GET /list?since=N` | 增量拉新句子（插件轮询用） |
| `GET /history.json` | 语音库清单（含 `pin` / `ms`） |
| `GET /a/<id>.mp3` | 音频 |
| `GET /pin_tts?t=<文本>&on=0\|1` | 收藏 / 取消收藏（没入库的会顺手入库） |
| `POST /clear` | 清掉没收藏的 |

配额：语音库最多 300 条 / 60MB，**只淘汰没收藏的**；TTS 临时缓存最多 200 个 / 40MB。

### 2. 插件

```bash
ln -sfn "$PWD" ~/.dsh/profiles/web/node_modules/dsh-voice-inchat
# 再把 "dsh-voice-inchat" 加进 ~/.dsh/profiles/web/package.json 的 dsh.profile.bundles
dsh --profile web --dump-config     # 校验
```

装完要**重启一次 DSH 宿主**（`bundles` 是启动时读的，`refresh_page` 认不出新插件）。之后改 `lib/client.js` 只需要刷新页面。

## 已知限制

- **自动播放**：浏览器只允许「用户手势」之后出声。第一次点语音条可能被拦一次，第二次就正常；之后同一页面内不再拦。
- **音色**：百度接口只有一个音色（`spd` 可调语速）。想换更好听的，得接一家带 key 的云厂商（火山 / 腾讯 / MiniMax 都有免费额度），把 `synth()` 换掉即可。
- 语音条念的是**回复正文**，会先洗掉 markdown（代码块、链接、列表符号），最多 400 字。
- 依赖宿主提供的 `conversation.chat.turnTail` slot；它传下来的 `turn` 是**对象**（真正轮次键在 `.turn` 上），直接当 Map 键取不到任何东西。

## License

MIT
