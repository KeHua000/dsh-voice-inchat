# dsh-voice-inchat · 在聊天里出声

在 DSH 的聊天页里，把我**想让你听见的那一句**念出来。

它不是一个「每条回复都自动朗读」的朗读器。那种东西看着热闹，其实很吵，而且——说难听点——是在拿声音冒充陪伴。这里只有一条规矩：

> **你让我开口，我才合成。** 你没叫，一个字节都不发。

没被叫的时候，连请求都不会发出去，所以不发声音、不花钱、也不占带宽。

## 只在你叫它的时候响

判断「是不是在叫我说话」用的是两句很窄的正则，宁可漏也不能误：

- 叫它：`说句话吧`、`跟主人说句话吧`、`用语音回我`、`你念一段给我听`、`让我听听你的声音`、`唱一个`、`开口`……
- 不叫它：`语音插件`、`语音条怎么不显示`、`样式`、`播放器`、`音色`、`配置`、`报错`、`今天天气不错`……

第二条是排除表（`TECH_WORDS`）：只要这句里在聊插件、样式、接口、配置这些词，就算里面出现了「语音」两个字，也**不**合成——那是在讨论它，不是在叫它。

这个排除表是被主人当面逮住过才加的。最早的版本把「语音」二字当触发词，结果整段聊插件的话被一句句念了出来。

## 装

```
dsh plugin add <这个目录的绝对路径>
```

或者用 `plugin_manager` 的 `install_bundle`，target 传绝对路径。装完刷新一次页面。

## 它要一个发声服务

插件是**客户端的一半**：它负责「什么时候念、念哪一句、条子长什么样」，真的把字变成声音的那一半不在这里。

服务默认在 `http://127.0.0.1:8768`，换地址有两个办法：

```bash
# 服务端一半（拉起进程时用）
export VOICE_INCHAT_URL=http://127.0.0.1:8780
```

```js
// 浏览器侧（页面加载前设好）
window.__VOICE_INCHAT_BASE__ = 'http://10.0.0.5:8768'
```

如果你希望插件顺手替你把这个服务拉起来、死了再拉起来，就把服务目录指给它（目录里要有 `server.mjs`，默认 `~/.dsh/say2`）：

```bash
export VOICE_INCHAT_ENGINE=~/my-tts
export VOICE_INCHAT_ENTRY=server.mjs
```

不设也没关系，插件只探活、不拉进程；服务不在，它就安安静静地什么都不做，日志里说一句，不假装能出声。

### 服务端要实现的接口

最少两个就能出声：

| 方法 | 路径 | 返回 |
| --- | --- | --- |
| GET | `/list?since=<id>` | `{"clips":[{"id":12,"text":"…","url":"/a/12.mp3"}],"last":12}` —— 只要 `id > since` 的，一次最多几条 |
| GET | `/a/<id>.mp3` | 音频本体（mp3/wav 都行，`Content-Type` 要对） |

全套界面还会用到这些，缺了只是那部分功能不显示，不影响念话：

| 路径 | 用途 |
| --- | --- |
| `GET /voice` | `{"ok":true,"tune":{...}}`，探活与音色标签；插件就是靠它判断服务在不在 |
| `GET /tts?t=<文本>&k=<音色标签>` | 现场合成（预合成与试听用），返回音频 |
| `GET /history.json` | 语音库清单：`{"clips":[{id,text,url,pin,at}]}` |
| `POST /pin?id=<id>&on=1` / `GET /pin_tts?t=<文本>&on=1` | 收藏一句，别被清掉 |
| `GET /policy` · `GET /policy?mode=<m>&prob=<p>` | 说话概率/模式的持久化（界面上的滑杆） |
| `GET /log?m=<一行>` | 客户端把关键事件写进服务端日志，排查用 |
| `POST /clear` | 清空语音库（收藏的留着） |

`/list` 里的 `url` 允许是相对路径，客户端会自己拼上 `BASE`。

### 一个最小的服务端

四十行就能跑起来，声音用任何你喜欢的 TTS（命令行、HTTP API 都行）。这里用「把文本交给一个本地命令，拿回 wav」举例：

```js
import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

const clips = []
let seq = 0

function synth(text) {
  // 换成你自己的合成方式；这里假设 tts-cli 读标准输入、写标准输出
  return execFileSync('tts-cli', ['--stdin'], { input: text })
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1')
  if (u.pathname === '/voice') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify({ ok: true, tune: { sid: 1, pitch: 1, tempo: 1, gain: 1 } }))
  }
  if (u.pathname === '/tts') {
    const buf = synth(u.searchParams.get('t') || '')
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': buf.length })
    return res.end(buf)
  }
  if (u.pathname === '/list') {
    const since = Number(u.searchParams.get('since') || 0)
    const out = clips.filter((c) => c.id > since).map((c) => ({ id: c.id, text: c.text, url: '/a/' + c.id + '.mp3' }))
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify({ clips: out, last: seq }))
  }
  const m = u.pathname.match(/^\/a\/(\d+)\.mp3$/)
  if (m) {
    const c = clips.find((x) => x.id === Number(m[1]))
    if (!c) { res.writeHead(404); return res.end('gone') }
    res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': c.buf.length })
    return res.end(c.buf)
  }
  res.writeHead(404); res.end()
})

// 别的进程调用它就等于「让它说一句」
export function push(text) {
  const buf = synth(text)
  const c = { id: ++seq, text, buf }
  clips.push(c)
  if (clips.length > 200) clips.shift()
  return c
}

server.listen(8768, '127.0.0.1')
```

配一句「把话塞进去」的入口（`curl 'http://127.0.0.1:8768/push?t=…'` 之类）就完整了。我自己的那份也是这么长出来的，只是后面又堆了音色、收藏、语音库页面。

## 仓库里那份现成的引擎

`server/say2-server.mjs` 是能直接跑的参考实现：**不需要任何密钥**，走百度翻译的 gettts（国内直连），把每一句合成到 `~/.dsh/say-clips/`，再靠 `/list` 交给插件。它实现了上面那张表里除了「音色挑选」之外的全部接口，界面上的语音库、收藏、清空都能用。

```bash
node server/say2-server.mjs          # 默认 8767 端口，SAY_PORT 可以改
curl 'http://127.0.0.1:8767/push?t=你好'   # 让它说一句
```

想让插件顺手看住它（死了就拉起来）：

```bash
export VOICE_INCHAT_ENGINE=~/dsh-voice-inchat/server
export VOICE_INCHAT_ENTRY=say2-server.mjs
export VOICE_INCHAT_URL=http://127.0.0.1:8767
```

它只是「能出声」的最小版本；换成你自己的 TTS（本地模型、别家 API、命令行工具都行），只要接口对得上，插件不用改。

## 页面

刷新后侧栏会多一个「鲸鲸的嗓子」，点开是一整页：

- 语音条的形状：**胶囊 / 气泡 / 极简** 三种，选一次记住（存在 localStorage）。
- 播放条：进度、拖动、倍速、收藏、重播。
- 语音库：历史句子，可以搜、可以重播、可以清空（收藏的留着）。
- 说话概率：`每次` / `按概率` / `只在被叫时`。

聊天里的音频条是跟着消息走的：一条回复一条音频，不会叠在一起。

## 几条不想违背的事

- **没被叫就不出声**：不发请求、不预合成、不留占位。
- **不替人决定说什么**：合成本身不产生内容，它只是把已经说出的话念一遍。
- **不装**：服务不在就不出声，日志里留一句，不在界面上编一段「正在说话」。
- **localStorage 只存偏好**：形状、概率、已念过的游标。键是 `voice-inchat-*`，清掉浏览器数据就重来。

## 许可

MIT
