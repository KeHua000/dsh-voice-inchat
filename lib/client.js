window.__ModuleLoader__.load({ id: "dsh-voice-inchat", factory: (require) => {
var __modules = {};
__modules["index.js"] = function (require, module, exports) {
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.apply = apply;
exports.inject = ['slots'];

var React = require('react');
var h = React.createElement;

// 鲸鲸的嗓子 —— DSH 里的语音条。
// 这个 GUI 跑在 WebView 里，mediaPlaybackRequiresUserGesture 默认开着：
// 只有在**手势处理的同一个 task 里**调 play() 才放行，异步 await 一次就过期。
// 所以：先把 mp3 抓成 blob 备好，再挂在 pointerup/click 里同步 play()。
// 发声服务的地址。默认本机 8768；换了端口或机器就改这儿（或开页面之前先设
// window.__VOICE_INCHAT_BASE__ = 'http://10.0.0.5:8768'）。
var BASE = (typeof window !== 'undefined' && window.__VOICE_INCHAT_BASE__) || 'http://127.0.0.1:8768';
var MOUNTS = { n: 0, done: false };
var SINCE_KEY = 'dsh-voice-inchat-since';
var BTN_ID = 'vi-btn';
var PANEL_ID = 'vi-panel';
var STYLE_ID = 'vi-style';

function log(msg) {
  try { fetch(BASE + '/log?m=' + encodeURIComponent(msg), { cache: 'no-store' }).catch(function () {}); } catch (e) {}
}

var CSS = [
  '#vi-btn{position:fixed;right:14px;bottom:88px;z-index:99998;width:46px;height:46px;border-radius:50%;',
  'border:1px solid #2b3a4a;background:#16212b;color:#7fe3b0;font-size:19px;line-height:44px;text-align:center;',
  'box-shadow:0 6px 20px rgba(0,0,0,.45);cursor:pointer;transition:transform .12s}',
  '#vi-btn:active{transform:scale(.92)}',
  '#vi-badge{position:absolute;top:-3px;right:-3px;min-width:17px;height:17px;padding:0 4px;border-radius:9px;',
  'background:#e2557a;color:#fff;font-size:11px;line-height:17px;text-align:center;display:none}',
  '#vi-panel{position:fixed;right:10px;bottom:76px;z-index:99999;width:min(340px,calc(100vw - 20px));max-height:62vh;',
  'display:none;flex-direction:column;background:#0f1620;border:1px solid #24313f;border-radius:16px;',
  'box-shadow:0 14px 44px rgba(0,0,0,.6);overflow:hidden;font-family:system-ui,-apple-system,sans-serif}',
  '#vi-panel.open{display:flex}',
  '#vi-head{display:flex;align-items:center;gap:8px;padding:11px 12px 8px;color:#cfd8e3;font-size:13px;font-weight:600}',
  '#vi-head .sp{flex:1}',
  '#vi-head button{background:none;border:0;color:#7c8899;font-size:16px;padding:2px 4px;cursor:pointer}',
  '#vi-search{display:flex;gap:8px;padding:0 12px 8px}',
  '#vi-search input{flex:1;min-width:0;background:#151f2a;border:1px solid #24313f;border-radius:10px;',
  'color:#cfd8e3;font-size:13px;padding:7px 10px;outline:none}',
  '#vi-chips{display:flex;gap:6px;padding:0 12px 8px}',
  '#vi-chips button{padding:4px 11px;border-radius:999px;border:1px solid #24313f;background:#131c26;',
  'color:#8b97a7;font-size:12px;cursor:pointer}',
  '#vi-chips button.on{background:#14301f;border-color:#2f7a52;color:#3ddc97}',
  '#vi-list{overflow-y:auto;padding:2px 10px 10px;flex:1}',
  '.vi-row{display:flex;flex-direction:column;align-items:flex-start;gap:3px;margin:7px 2px;cursor:pointer}',
  '.vi-bub{display:flex;align-items:center;gap:9px;height:36px;padding:0 13px;border-radius:18px;',
  'background:#1d2b39;color:#cfd8e3;transition:background .15s}',
  '.vi-row.on .vi-bub{background:#1f6b4a}',
  '.vi-tri{font-size:12px;color:#7fe3b0;width:12px;text-align:center}',
  '.vi-track{position:relative;width:var(--w,90px);height:3px;background:#3a4a5a;border-radius:2px;overflow:hidden}',
  '.vi-fill{position:absolute;left:0;top:0;height:100%;width:0;background:#3ddc97;border-radius:2px}',
  '.vi-dur{font-size:12px;color:#9aa7b5;font-variant-numeric:tabular-nums}',
  '.vi-meta{font-size:11px;color:#5d6a7a;padding-left:6px}',
  '#vi-empty{padding:18px 12px;text-align:center;color:#5d6a7a;font-size:12px}'
].join('\n');

function el(tag, cls, txt) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (txt != null) e.textContent = txt;
  return e;
}

function fmtDur(ms) {
  var s = Math.round((ms || 0) / 1000);
  return s + '″';
}

function fmtTime(iso) {
  try {
    var d = new Date(iso);
    var h = String(d.getHours()).padStart(2, '0');
    var m = String(d.getMinutes()).padStart(2, '0');
    return h + ':' + m;
  } catch (e) { return ''; }
}


// ===================== 行内语音条（conversation.chat.turnTail） =====================
// 放在「每轮最后一条助手消息」下方，是消息流里的一行，不是浮层。
// 消息正文不动 → 搜索聊天记录的插件照样能搜到。

// markdown 洗成能念的普通话
function speakable(md) {
  var s = String(md || '');
  s = s.replace(/```[\s\S]*?```/g, ' ');
  s = s.replace(/\[表情[:：][^\]]*\]/g, ' ');
  s = s.replace(/https?:\/\/\S+/g, ' ');
  s = s.replace(/`([^`]*)`/g, '$1');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  s = s.replace(/^\s{0,3}>\s?/gm, '');
  s = s.replace(/^\s{0,3}[-*+]\s+/gm, '');
  s = s.replace(/[*_~]{1,3}/g, '');
  s = s.replace(/\|/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  // 朗读只要开头一段：超过 180 字的截到最近的句末，别把整篇念出来
  if (s.length > 180) {
    var cut = s.slice(0, 180);
    var m = cut.match(/^[\s\S]*[。！？!?\n]/);
    s = (m ? m[0] : cut).trim();
  }
  return s;
}

// 全文一个 audio 实例：一次只播一条，切走就换 src
var sharedAudio = null;
var audioListeners = new Set();
var RETRY = {};
var TUNE_TAG = '';
function ttsUrl(t) { return BASE + '/tts?t=' + encodeURIComponent(t) + '&k=' + (TUNE_TAG || '1'); }
function getAudio() {
  if (sharedAudio) return sharedAudio;
  sharedAudio = new Audio();
  sharedAudio.preload = 'auto';
  ['error', 'stalled', 'suspend', 'abort'].forEach(function (ev) {
    sharedAudio.addEventListener(ev, function () {
      try {
        var e = sharedAudio.error;
        log('audio ' + ev + ' code=' + (e ? e.code : 0) + ' net=' + sharedAudio.networkState + ' ready=' + sharedAudio.readyState + ' src=' + String(sharedAudio.currentSrc || sharedAudio.src || '').slice(-40));
        // 出错（多半是服务刚重启/网络抖）自动补一次：换个时间戳重载，保住这次播放
        if (ev === 'error' && sharedAudio.src && (RETRY[sharedAudio.src] || 0) < 2) {
          var u = sharedAudio.src;
          RETRY[u] = (RETRY[u] || 0) + 1;
          var base = u.replace(/([?&])r=\d+(&|$)/g, '$1').replace(/[?&]$/, '');
          var sep = base.indexOf('?') >= 0 ? '&' : '?';
          var wasPlaying = !sharedAudio.paused;
          sharedAudio.src = base + sep + 'r=' + Date.now();
          sharedAudio.load();
          if (wasPlaying) { try { sharedAudio.play().catch(function () {}); } catch (er) {} }
          log('audio retry#' + RETRY[u] + ' ' + u.slice(-50));
        }
      } catch (err) {}
    });
  });
  ['timeupdate', 'play', 'pause', 'ended', 'loadedmetadata', 'durationchange'].forEach(function (ev) {
    sharedAudio.addEventListener(ev, function () {
      audioListeners.forEach(function (fn) { try { fn(); } catch (e) {} });
    });
  });
  return sharedAudio;
}

// ---------- 策略：每条 / 主人叫 / 概率 ----------
var POLICY_KEY = 'voice-inchat-policy-v2';
var policySubs = new Set();
var CALL_WORDS = /(说|念|读|讲|唱|来|发)(一?句|一下|一段|一个|个)|用语音|发语音|语音(条?)?.{0,4}(回|说|念)|让我听听|我想听你|你(说|念|读|唱)(给|一)|开(口|嗓)|(说|念|读|讲|唱)给|给我(说|念|读|唱)/;
// 出现这些词说明在聊插件/代码，不是在叫我开口
var TECH_WORDS = /插件|设置|样式|进度条|拖动|拖不|星标|收藏|合成|接口|代码|配置|bug|报错|失败|缓存|音量|播放器|音色|TTS/i;

function getPolicy() {
  try {
    var p = JSON.parse(localStorage.getItem(POLICY_KEY) || '{}') || {};
    return { mode: (p.mode === 'every' || p.mode === 'prob' || p.mode === 'call') ? p.mode : 'every', prob: (typeof p.prob === 'number' && p.prob >= 0 && p.prob <= 100) ? p.prob : 30 };
  } catch (e) { return { mode: 'every', prob: 30 }; }
}
function pushPolicy(p) {
  try { fetch(BASE + '/policy?mode=' + p.mode + '&prob=' + p.prob).catch(function () {}); } catch (e) {}
}
function setPolicy(next) {
  var p = { mode: next.mode, prob: next.prob };
  try { localStorage.setItem(POLICY_KEY, JSON.stringify(p)); } catch (e) {}
  policySubs.forEach(function (fn) { try { fn(); } catch (e) {} });
  log('policy ' + p.mode + ' ' + p.prob + '%');
  pushPolicy(p);
}
// 服务端存的策略优先（这样从外面一条 curl 就能改，不用主人自己点设置）
function syncPolicy() {
  try {
    fetch(BASE + '/policy').then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.mode) return;
      var cur = getPolicy();
      var prob = typeof j.prob === 'number' ? j.prob : cur.prob;
      if (cur.mode !== j.mode || cur.prob !== prob) {
        try { localStorage.setItem(POLICY_KEY, JSON.stringify({ mode: j.mode, prob: prob })); } catch (e) {}
        policySubs.forEach(function (fn) { try { fn(); } catch (e) {} });
        log('policy synced ' + j.mode + ' ' + prob);
      }
    }).catch(function () {});
  } catch (e) {}
}
function usePolicy() {
  var st = React.useState(getPolicy());
  var setP = st[1];
  React.useEffect(function () {
    var fn = function () { setP(getPolicy()); };
    policySubs.add(fn);
    return function () { policySubs.delete(fn); };
  }, []);
  return st[0];
}

// ---------- 语音条长相：三种样式 ----------
var LOOK_KEY = 'voice-inchat-look';
var LOOKS = ['capsule', 'wave', 'simple'];
var LOOK_NAMES = { capsule: '胶囊', wave: '波形', simple: '极简' };
var lookSubs = new Set();
function getLook() {
  try { var v = localStorage.getItem(LOOK_KEY) || ''; return LOOKS.indexOf(v) >= 0 ? v : 'capsule'; } catch (e) { return 'capsule'; }
}
function setLook(v) {
  if (LOOKS.indexOf(v) < 0) v = 'capsule';
  try { localStorage.setItem(LOOK_KEY, v); } catch (e) {}
  lookSubs.forEach(function (fn) { try { fn(); } catch (e) {} });
  log('look ' + v);
}
function useLook() {
  var st = React.useState(getLook());
  var setL = st[1];
  React.useEffect(function () {
    var fn = function () { setL(getLook()); };
    lookSubs.add(fn);
    return function () { lookSubs.delete(fn); };
  }, []);
  return st[0];
}
// 秒 → 0:07
function mmss(sec) {
  var s = Math.max(0, Math.round(sec || 0));
  var m = Math.floor(s / 60);
  var r = s % 60;
  return m + ':' + (r < 10 ? '0' : '') + r;
}

// 收藏状态：同文本共享一份内存表
var PIN_MAP = {};
var TEXT_CACHE = {};
var USER_CACHE = {};
var LAST_USER = '';
function nodeText(n) {
  var d = (n && n.data) || {};
  if (typeof d.text === 'string' && d.text) return d.text;
  if (Array.isArray(d.content)) {           // user 节点：content = [{type:'text', text:'…'}]
    var cs = [];
    for (var q = 0; q < d.content.length; q++) {
      var c = d.content[q];
      if (c && typeof c.text === 'string' && c.text) cs.push(c.text);
    }
    if (cs.length) return cs.join(' ');
  }
  if (d.blocks) {
    var ps = [];
    for (var i = 0; i < d.blocks.length; i++) { var b = d.blocks[i]; if (b && typeof b.text === 'string' && b.text) ps.push(b.text); }
    return ps.join(' ');
  }
  return '';
}
function latestUserText(snapshot) {
  try {
    var order = snapshot.order || [];
    for (var i = order.length - 1; i >= 0; i--) {
      var n = snapshot.nodes.get(order[i]);
      if (!n || String(n.kind || '').indexOf('user') < 0) continue;
      var t = nodeText(n);
      if (t) return t;
    }
  } catch (e) {}
  return '';
}
var pinSubs = new Set();
function markPin(text, on) {
  PIN_MAP[text] = on;
  pinSubs.forEach(function (fn) { try { fn(); } catch (e) {} });
}
function requestPin(text, on) {
  var go = function () {
    fetch(BASE + '/pin_tts?t=' + encodeURIComponent(text) + '&on=' + (on ? '1' : '0'))
      .then(function (r) { return r.json(); })
      .then(function (j) { markPin(text, !!(j && j.pin)); })
      .catch(function (e) { log('pin failed ' + (e && e.message)); });
  };
  // 第一次见到这句时先跟服务端对一下已有的 ★
  if (PIN_MAP[text] === undefined) {
    fetch(BASE + '/history.json')
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var list = (j && j.clips) || [];
        for (var i = 0; i < list.length; i++) {
          var c = list[i];
          if (c && c.text && PIN_MAP[c.text.trim()] === undefined) PIN_MAP[c.text.trim()] = !!c.pin;
        }
        go();
      })
      .catch(function () { go(); });
  } else go();
}

// —— 「这一轮以前真的生成过语音」的记录 ——
// 主人 11-28 的规则：他叫我说话的那一轮才有语音条；条子一旦生成过就永远留在聊天记录里。
var SPOKEN_KEY = 'voice-inchat-spoken-v2';
var SPOKEN = {};
try {
  var rawSpoken = JSON.parse(localStorage.getItem(SPOKEN_KEY) || '[]');
  if (rawSpoken && typeof rawSpoken.length === 'number') {
    for (var si = 0; si < rawSpoken.length; si++) SPOKEN[String(rawSpoken[si])] = 1;
  }
} catch (e) {}
function hashText(s) {
  var h = 5381;
  for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36) + '-' + s.length;
}
function markSpoken(text) {
  if (!text) return;
  var k = hashText(text);
  if (SPOKEN[k]) return;
  SPOKEN[k] = 1;
  try {
    var keys = Object.keys(SPOKEN);
    if (keys.length > 800) keys = keys.slice(-800);
    localStorage.setItem(SPOKEN_KEY, JSON.stringify(keys));
  } catch (e) {}
}
// 被叫的那一轮自动念出来：模块级只留一个「想自动播的句子」，避免多头抢同一个 audio
var autoWant = null;
function autoPlay(url, text) {
  var a = getAudio();
  if (url && a.src && a.src.indexOf(url) >= 0 && !a.paused) return;   // 就是这句，正在播
  if (a.src && !a.paused && (!url || a.src.indexOf(url) < 0)) return; // 别的句子在播，别打断
  autoWant = { url: url, text: text };
  try {
    a.src = url;
    var p = a.play();
    if (p && p.catch) p.catch(function (err) { log('auto play rejected ' + err.name + ' ' + err.message); });
    else log('auto play ok ' + text.length);
  } catch (e) { log('auto play threw ' + e.message); }
}

// 服务端语音库里已经存在的句子也算「生成过」（换设备/清缓存后仍显示）
var CLIP_TEXTS = {};
function loadClipTexts() {
  fetch(BASE + '/history.json').then(function (r) { return r.json(); }).then(function (j) {
    var list = (j && j.clips) || [];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c && c.text) CLIP_TEXTS[c.text.trim()] = 1;
    }
    pinSubs.forEach(function (fn) { try { fn(); } catch (e) {} });
  }).catch(function () {});
}

function InlineVoiceBar(props) {
  // slot 传下来的是 location.turn（对象，真键在 .turn 上），两种形状都兼容
  var turnProp = props.turn;
  var turn = (turnProp && typeof turnProp === 'object') ? turnProp.turn : turnProp;
  var useChat = props.useChat;

  // 这一轮助手说过的全部文字（text block 拼起来）
  var text = useChat ? useChat(function (snapshot) {
    try {
      var keys = (turn === undefined || turn === null) ? [] : (snapshot.locations.getTurn(turn) || []);
      var out = [];
      for (var i = 0; i < keys.length; i++) {
        var n = snapshot.nodes.get(keys[i]);
        if (n && n.kind === 'assistant-step' && n.data && n.data.blocks) {
          for (var j = 0; j < n.data.blocks.length; j++) {
            var b = n.data.blocks[j];
            if (b && b.kind === 'text' && b.text) out.push(b.text);
          }
        }
      }
      var joined = out.join('\n');
      if (joined) TEXT_CACHE[turn] = joined;
      return joined || TEXT_CACHE[turn] || '';
    } catch (e) { return ''; }
  }) : '';

  // 最后一条用户消息：判断「主人叫」用
  var lastUser = useChat ? useChat(function (snapshot) {
    try {
      var keys = (turn === undefined || turn === null) ? [] : (snapshot.locations.getTurn(turn) || []);
      var users = [];
      for (var i = 0; i < keys.length; i++) {
        var n = snapshot.nodes.get(keys[i]);
        if (!n || String(n.kind || '').indexOf('user') < 0) continue;
        var d = n.data || {};
        var t = typeof d.text === 'string' ? d.text : '';
        if (!t && d.blocks) {
          var ps = [];
          for (var j = 0; j < d.blocks.length; j++) { var b = d.blocks[j]; if (b && typeof b.text === 'string') ps.push(b.text); }
          t = ps.join(' ');
        }
        if (t) users.push(t);
      }
      var joinedUser = users.join(' ');
      if (!joinedUser) joinedUser = latestUserText(snapshot);
      if (joinedUser) { USER_CACHE[turn] = joinedUser; LAST_USER = joinedUser; }
      return joinedUser || USER_CACHE[turn] || LAST_USER || '';
    } catch (e) { return ''; }
  }) : '';

  var speak = React.useMemo(function () { return speakable(text); }, [text]);
  var lastUser = useChat ? useChat(function (snapshot) {
    try {
      var keys = (turn === undefined || turn === null) ? [] : (snapshot.locations.getTurn(turn) || []);
      var users = [];
      for (var i = 0; i < keys.length; i++) {
        var n = snapshot.nodes.get(keys[i]);
        if (!n || String(n.kind || '').indexOf('user') < 0) continue;
        var d = n.data || {};
        var t = typeof d.text === 'string' ? d.text : '';
        if (!t && d.blocks) {
          var ps = [];
          for (var j = 0; j < d.blocks.length; j++) { var b = d.blocks[j]; if (b && typeof b.text === 'string') ps.push(b.text); }
          t = ps.join(' ');
        }
        if (t) users.push(t);
      }
      var joinedUser = users.join(' ');
      if (!joinedUser) joinedUser = latestUserText(snapshot);
      if (joinedUser) { USER_CACHE[turn] = joinedUser; LAST_USER = joinedUser; }
      return joinedUser || USER_CACHE[turn] || LAST_USER || '';
    } catch (e) { return ''; }
  }) : '';

  var speak = React.useMemo(function () { return speakable(text); }, [text]);
  var policy = usePolicy();
  var look = useLook();

  var st = React.useState(0);
  var setTick = st[1];
  React.useEffect(function () {
    var fn = function () { setTick(function (x) { return x + 1; }); };
    audioListeners.add(fn);
    pinSubs.add(fn);
    return function () { audioListeners.delete(fn); pinSubs.delete(fn); };
  }, []);

  var scrub = React.useRef(null);
  var pendingSeek = React.useRef(null);
  React.useEffect(function () {
    var fn = function () {
      var aa = getAudio();
      if (pendingSeek.current !== null && isFinite(aa.duration) && aa.duration > 0) {
        try { aa.currentTime = pendingSeek.current * aa.duration; } catch (e) {}
        pendingSeek.current = null;
      }
    };
    audioListeners.add(fn);
    return function () { audioListeners.delete(fn); };
  }, []);

  var bars = React.useMemo(function () {
    var seed = 0, i;
    for (i = 0; i < speak.length; i++) seed = (seed * 31 + speak.charCodeAt(i)) | 0;
    var out = [];
    for (i = 0; i < 12; i++) {
      seed = (seed * 1103515245 + 12345) | 0;
      out.push(0.35 + (Math.abs(seed % 1000) / 1000) * 0.65);
    }
    return out;
  }, [speak]);

  // 规则（主人 11-28 亲口定）：**只有他叫我说话的那一轮才出条**；出过的条子永远留在记录里。
  // 所以显示 = 这一轮被叫 || 这句话以前生成过（本地记录 / 服务端历史 / 已收藏）。
  var tickN = st[0];
  var asked = React.useMemo(function () {
    if (!speak) return false;
    if (policy.mode === 'every') return true;
    if (policy.mode === 'prob') {
      var n = parseInt(hashText(speak).split('-')[0], 36) % 100;
      return n < policy.prob;
    }
    var _s = String(lastUser || '');
    if (!_s) return false;
    if (TECH_WORDS.test(_s)) return false;
    return CALL_WORDS.test(_s);
  }, [speak, policy.mode, policy.prob, lastUser]);
  var known = React.useMemo(function () {
    if (!speak) return false;
    var t = speak.trim();
    return !!(SPOKEN[hashText(speak)] || CLIP_TEXTS[t] || PIN_MAP[t] || PIN_MAP[speak]);
  }, [speak, tickN]);
  var show = !!(speak && (asked || known));

  // 提前合成：语音条一出现就让服务端开始算，点开时多半已经在缓存里了
  // 只有这一轮真会长出语音条（被叫了 / 这段以前生成过）才预热；否则连请求都不发
  var preUrl = (asked && speak) ? ttsUrl(speak) : null;
  React.useEffect(function () {
    if (!preUrl) return;
    try { fetch(preUrl).catch(function () {}); } catch (e) {}
  }, [preUrl]);

  // 长按弹出的小菜单（收藏 / 取消收藏）
  var menuSt = React.useState(false);
  var menuOpen = menuSt[0], setMenuOpen = menuSt[1];
  React.useEffect(function () {
    if (!menuOpen) return;
    var close = function () { setMenuOpen(false); };
    var id = setTimeout(function () { document.addEventListener('pointerdown', close, true); }, 0);
    return function () { clearTimeout(id); document.removeEventListener('pointerdown', close, true); };
  }, [menuOpen]);

  // 这一轮既然被叫了，就把「已生成」记下来，之后切模式/刷新都不会让条子消失
  React.useEffect(function () {
    if (!asked || !speak) return;
    markSpoken(speak);
    try { autoPlay(ttsUrl(speak), speak); } catch (e) {}
  }, [asked, speak]);

  // 探针：确认 slot 到底传了什么（诊断用，稳定后可撤）
  var lastLog = React.useRef('');
  React.useEffect(function () {
    var key = turn + '|' + speak.length + '|' + show;
    if (lastLog.current === key) return;
    lastLog.current = key;
    log('bar turn=' + turn + ' len=' + speak.length + ' lu=' + String(lastUser || '').length + ' mode=' + policy.mode + ' show=' + show + ' asked=' + asked + ' known=' + known);
  }, [turn, speak, show, policy.mode]);

  if (!speak || !show) return null;

  var url = ttsUrl(speak);
  var a = getAudio();
  var mine = !!(a.src && url && a.src.indexOf(url) >= 0);
  var playing = mine && !a.paused;
  var dur = (mine && isFinite(a.duration) && a.duration > 0) ? a.duration : 0;
  var estSecs = Math.max(1, Math.round((speak.length * 200 + 600) / 1000));
  var total = dur > 0 ? dur : estSecs;
  var cur = mine ? (a.currentTime || 0) : 0;
  var ratio = scrub.current !== null ? scrub.current : (total > 0 ? Math.min(1, cur / total) : 0);
  var pinned = !!PIN_MAP[speak];

  // 没开始播就先挂上 src 并 play（必须和手势同一个 task，不能 await）
  function startAt(r) {
    if (!mine) {
      a.src = url;
      try { a.currentTime = 0; } catch (e) {}
      var p0 = a.play();
      if (p0 && p0.catch) p0.catch(function (err) { log('inline play rejected ' + err.name + ' ' + err.message); });
    }
    if (typeof r === 'number') {
      if (a.duration > 0) { try { a.currentTime = r * a.duration; } catch (e) {} }
      else pendingSeek.current = r;
    }
  }

  function togglePlay(ev) {
    ev.stopPropagation();
    log('tap play mine=' + mine + ' paused=' + a.paused + ' ready=' + a.readyState + ' net=' + a.networkState);
    if (!mine) { startAt(null); return; }
    if (a.paused) {
      try { var p1 = a.play(); if (p1 && p1.catch) p1.catch(function (err) { log('toggle play rejected ' + err.name); }); } catch (e) { log('toggle play threw ' + e.message); }
    } else { a.pause(); }
  }

  var seekAt = 0;
  function owns() { return !!(url && a.src && a.src.indexOf(url) === 0); }

  // 一次 seek 不一定生效（媒体还没缓冲到那里时会静默忽略），补挂在 canplay/progress 上重试一次
  function forceSeek(t) {
    try { a.currentTime = t; } catch (e) {}
    if (Math.abs(a.currentTime - t) < 0.25) return;
    var once = function () {
      try { a.currentTime = t; } catch (e) {}
      a.removeEventListener('loadedmetadata', once);
      a.removeEventListener('canplay', once);
      a.removeEventListener('progress', once);
      a.removeEventListener('timeupdate', once);
    };
    a.addEventListener('loadedmetadata', once);
    a.addEventListener('canplay', once);
    a.addEventListener('progress', once);
    a.addEventListener('timeupdate', once);
  }

  function seekTo(v, live) {
    scrub.current = v;
    setTick(function (x) { return x + 1; });
    if (!live) return;
    var d = a.duration;
    if (!(d > 0)) return;
    var t = Date.now();
    if (t - seekAt < 60) return;
    seekAt = t;
    forceSeek(Math.max(0, Math.min(d - 0.05, v * d)));
  }

  function onTrackDown(ev) {
    // 上一次拖动如果没收到 pointerup，残留的拦截器会吞掉所有手势：先强制清一次
    try { if (typeof window.__viDragOff === 'function') window.__viDragOff(); } catch (e) {}
    ev.stopPropagation();
    if (ev.cancelable) ev.preventDefault();
    var node = ev.currentTarget;
    var id = ev.pointerId;
    try { if (node.setPointerCapture && id !== undefined) node.setPointerCapture(id); } catch (e) {}
    var had = owns();
    var frac = function (clientX) {
      var r = node.getBoundingClientRect();
      var x = r.width > 0 ? (clientX - r.left) / r.width : 0;
      return Math.min(1, Math.max(0, x));
    };
    // 屏幕左缘 24px 留给系统返回手势，免得一拖就把侧栏翻出来
    if (typeof ev.clientX === 'number' && ev.clientX < 24) return;
    function xOf(e2) {
      if (!e2) return null;
      if (e2.touches && e2.touches.length) return e2.touches[0].clientX;
      if (e2.changedTouches && e2.changedTouches.length) return e2.changedTouches[0].clientX;
      return typeof e2.clientX === 'number' ? e2.clientX : null;
    }
    seekTo(frac(xOf(ev) || 0), had);
    log('drag down x=' + Math.round(xOf(ev) || 0) + ' had=' + had);

    // 自己的 mv/up/cancel 先注册在 window 捕获阶段（pointer 与 touch 双通道：
    // 一旦哪条通道的默认行为被拦，另一条还能送坐标），保证比下面的拦截器先跑
    var moves = 0;
    var mv = function (e2) { var x = xOf(e2); if (x == null) return; moves++; seekTo(frac(x), had); };
    var cancel = function () { off(); scrub.current = null; setTick(function (x) { return x + 1; }); };
    var up = function () {
      var keep = scrub.current;
      log('drag up at=' + (keep == null ? 'null' : keep.toFixed(2)) + ' had=' + had + ' moves=' + moves);
      off();
      if (typeof keep === 'number') {
        if (had) {
          var d = a.duration;
          if (d > 0) {
            forceSeek(Math.min(d - 0.05, keep * d));
            log('seek applied ct=' + a.currentTime.toFixed(2) + ' d=' + d.toFixed(2) + ' seekable=' + (a.seekable && a.seekable.length ? a.seekable.end(0).toFixed(1) : 'none'));
            // 在轨道上点/拖之后直接从那句开始放（主人要的「点一下就跳到那里播放」）
            if (a.paused) { try { var p2 = a.play(); if (p2 && p2.catch) p2.catch(function (err) { log('seek play rejected ' + err.name); }); } catch (e) {} }
          }
        } else { startAt(keep); }   // 还没装载：松手才开始放，从按住的位置起
      }
      scrub.current = null;
      setTick(function (x) { return x + 1; });
    };
    window.addEventListener('pointermove', mv, true);
    window.addEventListener('touchmove', mv, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('touchend', up, true);
    window.addEventListener('touchcancel', up, true);
    window.addEventListener('pointercancel', cancel, true);

    // 之后注册的拦截器只“截停”不再 preventDefault：preventDefault 会让浏览器撤掉
    // 后续 pointermove（换成 pointercancel），拖动就收不到坐标了。滚动由 track 的 touch-action:none 管。
    var guard = function (e) { e.stopPropagation(); };
    var guardOpt = { capture: true, passive: true };
    var off = function () {
      window.removeEventListener('pointermove', mv, true);
      window.removeEventListener('touchmove', mv, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('touchend', up, true);
      window.removeEventListener('touchcancel', up, true);
      window.removeEventListener('pointercancel', cancel, true);
      try {
        window.removeEventListener('touchstart', guard, guardOpt);
        window.removeEventListener('touchmove', guard, guardOpt);
        window.removeEventListener('touchend', guard, guardOpt);
        window.removeEventListener('pointermove', guard, guardOpt);
      } catch (e) {}
      try { if (node.releasePointerCapture && node.hasPointerCapture && node.hasPointerCapture(id)) node.releasePointerCapture(id); } catch (e) {}
      try { window.__viDragOff = null; } catch (e) {}
    };
    try { window.__viDragOff = off; } catch (e) {}
    try {
      window.addEventListener('touchstart', guard, guardOpt);
      window.addEventListener('touchmove', guard, guardOpt);
      window.addEventListener('touchend', guard, guardOpt);
      window.addEventListener('pointermove', guard, guardOpt);
    } catch (e) {}
  }


  function togglePin(ev) {
    ev.stopPropagation();
    var want = !pinned;
    markPin(speak, want);            // 先本地翻面：星星立刻变金/熄灭
    fetch(BASE + '/pin_tts?t=' + encodeURIComponent(speak) + '&on=' + (want ? '1' : '0'))
      .then(function (r) { return r.json(); })
      .then(function (j) { if (j && typeof j.pin === 'boolean') markPin(speak, j.pin); })
      .catch(function (e) { log('pin failed ' + (e && e.message)); markPin(speak, !want); });
  }

  var trackW = look === 'wave' ? Math.min(190, 70 + estSecs * 6) : Math.min(250, 120 + estSecs * 7);
  var shown = mine ? cur : 0;
  var pct = (Math.min(1, Math.max(0, ratio)) * 100).toFixed(2) + '%';

  function track(hgt, trackColor, fillColor, knob) {
    var hit = Math.max(34, hgt + 24);
    var base = { position: 'absolute', left: 0, height: hgt, borderRadius: 999, top: '50%', marginTop: -hgt / 2 };
    return h('div', {
      onPointerDown: onTrackDown,
      title: '按住左右拖动，可以跳着听',
      style: {
        position: 'relative', flex: '1 1 auto', minWidth: 64, height: hit,
        touchAction: 'none', WebkitUserSelect: 'none', userSelect: 'none',
        WebkitTouchCallout: 'none', cursor: 'pointer'
      }
    },
      h('div', { style: Object.assign({}, base, { right: 0, background: trackColor }) }),
      h('div', { style: Object.assign({}, base, { right: 'auto', width: pct, background: fillColor }) }),
      knob ? h('div', {
        style: {
          position: 'absolute', left: pct, top: '50%', marginTop: -knob / 2, marginLeft: -knob / 2,
          width: knob, height: knob, borderRadius: '50%', background: '#fff',
          border: '2px solid ' + fillColor, boxShadow: '0 1px 5px rgba(0,0,0,.45)', pointerEvents: 'none'
        }
      }) : null
    );
  }

  var star = {
    flex: '0 0 auto', width: 26, height: 26, padding: 0, borderRadius: 13, cursor: 'pointer',
    font: 'inherit', fontSize: 14, lineHeight: '24px', textAlign: 'center', background: 'transparent',
    border: '1px solid ' + (pinned ? 'rgba(245,196,81,.55)' : 'rgba(140,160,180,.28)'),
    color: pinned ? '#f5c451' : '#7b8794'
  };
  var timeText = mine ? mmss(shown) + ' / ' + mmss(total) : mmss(total);

  var playGlyph = playing ? '\u275a\u275a' : '\u25b6';
  var wrap = { display: 'inline-flex', alignItems: 'center', gap: 10, margin: '8px 0 2px', maxWidth: '100%' };
  var timeStyle = { fontSize: 11, color: '#8b96a3', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

  try {
    // ① 胶囊（默认，照主人给的图：整条圆角胶囊 + 实心胶囊进度 + 白色圆点滑块）
    if (look === 'capsule') {
      return h('div', {
        className: 'vi-inline',
        style: Object.assign({}, wrap, {
          padding: '5px 12px 5px 6px', borderRadius: 999,
          background: 'rgba(59,130,246,.10)', border: '1px solid rgba(59,130,246,.32)'
        })
      },
        h('button', {
          type: 'button', onClick: togglePlay, 'aria-label': '播放这条语音',
          style: {
            flex: '0 0 auto', width: 26, height: 26, borderRadius: 13, border: 0, padding: 0,
            background: '#3b82f6', color: '#fff', fontSize: 11, lineHeight: '26px', textAlign: 'center', cursor: 'pointer'
          }
        }, playGlyph),
        h('div', { style: { flex: '1 1 auto', minWidth: 76, maxWidth: trackW, display: 'flex', alignItems: 'center' } }, track(6, 'rgba(140,160,180,.26)', '#3b82f6', 15)),
        h('span', { style: timeStyle }, timeText),
        h('button', {
          type: 'button', onClick: togglePin,
          'aria-label': pinned ? '取消收藏' : '收藏',
          title: pinned ? '已收藏，点一下取消' : '收藏这条语音',
          style: star
        }, pinned ? '\u2605' : '\u2606')
      );
    }

    // ② 极简：无边框，细线进度 + 小圆点
    if (look === 'simple') {
      return h('div', { className: 'vi-inline', style: Object.assign({}, wrap, { gap: 8, margin: '6px 0 2px' }) },
        h('button', {
          type: 'button', onClick: togglePlay, 'aria-label': '播放这条语音',
          style: { flex: '0 0 auto', border: 0, background: 'transparent', padding: 0, width: 20, color: '#5f9cf7', fontSize: 13, lineHeight: '20px', cursor: 'pointer' }
        }, playGlyph),
        h('div', { style: { flex: '1 1 auto', minWidth: 76, maxWidth: trackW, display: 'flex', alignItems: 'center' } }, track(3, 'rgba(140,160,180,.26)', '#3b82f6', 12)),
        h('span', { style: timeStyle }, timeText),
        h('button', {
          type: 'button', onClick: togglePin,
          'aria-label': pinned ? '取消收藏' : '收藏',
          title: pinned ? '已收藏，点一下取消' : '收藏这条语音',
          style: star
        }, pinned ? '\u2605' : '\u2606')
      );
    }

    // ③ 波形：绿色柱子（早先那版的样子）
    var pill = {
      display: 'flex', alignItems: 'center', gap: 8, height: 34, padding: '0 12px',
      borderRadius: 17, maxWidth: '100%', WebkitUserSelect: 'none', userSelect: 'none',
      WebkitTouchCallout: 'none', touchAction: 'none',
      border: '1px solid ' + (playing ? 'rgba(59,130,246,.75)' : 'rgba(140,160,180,.32)'),
      background: playing ? 'rgba(59,130,246,.20)' : 'rgba(140,160,180,.13)',
      color: '#dfe7ef', font: 'inherit', cursor: 'pointer'
    };
    return h('div', { className: 'vi-inline', style: Object.assign({}, wrap, { gap: 8 }) },
      h('button', { type: 'button', onClick: togglePlay, 'aria-label': '播放这条语音', style: pill },
        h('span', { style: { fontSize: 12, width: 12, textAlign: 'center', opacity: .95 } }, playGlyph),
        h('span', {
          onPointerDown: onTrackDown,
          title: '按住左右拖动可以跳着听',
          style: { position: 'relative', display: 'flex', alignItems: 'center', gap: 2, height: 34, maxWidth: trackW, touchAction: 'none', WebkitUserSelect: 'none', userSelect: 'none', cursor: 'pointer' }
        },
          bars.map(function (v, i) {
            var on = ratio > (i + 0.5) / bars.length;
            return h('i', {
              key: i,
              style: {
                display: 'block', flex: '1 1 0', height: Math.round(6 + v * 12), borderRadius: 1,
                background: on ? '#5f9cf7' : 'rgba(220,235,250,.4)'
              }
            });
          })
        ),
        h('span', { style: { fontSize: 12, color: '#b8c4d2', fontVariantNumeric: 'tabular-nums', minWidth: 44, textAlign: 'right' } }, timeText)
      ),
      h('button', {
        type: 'button', onClick: togglePin,
        'aria-label': pinned ? '取消收藏' : '收藏',
        title: pinned ? '已收藏，点一下取消' : '收藏这条语音',
        style: star
      }, pinned ? '\u2605' : '\u2606')
    );
  } catch (e) { log('bar render threw ' + (e && e.message)); return null; }
}

// ---------- 设置页：鲸鲸的嗓子 ----------
function VoiceSettings() {
  var policy = usePolicy();
  var look0 = useLook();
  var st = React.useState({ total: 0, pinned: 0, bytes: 0 });
  var info = st[0], setInfo = st[1];
  var msgSt = React.useState('');
  var msg = msgSt[0], setMsg = msgSt[1];

  var refresh = React.useCallback(function () {
    fetch(BASE + '/history.json').then(function (r) { return r.json(); }).then(function (j) {
      var list = (j && j.clips) || [];
      var bytes = 0, pinned = 0;
      for (var i = 0; i < list.length; i++) { bytes += (list[i].bytes || 0); if (list[i].pin) pinned++; }
      setInfo({ total: list.length, pinned: pinned, bytes: bytes });
      for (var k = 0; k < list.length; k++) PIN_MAP[(list[k].text || '').trim()] = !!list[k].pin;
    }).catch(function () {});
  }, []);
  React.useEffect(refresh, [refresh]);

  var MB = (info.bytes / 1e6).toFixed(1);

  function clearUnpinned() {
    fetch(BASE + '/clear', { method: 'POST' }).then(function () { setMsg('已清空，收藏的都留着'); refresh(); }).catch(function () { setMsg('清空失败'); });
  }

  var rowStyle = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 0', borderBottom: '1px solid rgba(140,160,180,.16)' };
  var labelStyle = { fontSize: 14, color: 'var(--dsw-alias-label-primary, #e6e6e6)' };
  var hintStyle = { fontSize: 12, opacity: .55, marginTop: 4, lineHeight: '18px' };
  var radioStyle = function (on) { return { display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 14, padding: '6px 0', color: on ? '#3ddc97' : 'var(--dsw-alias-label-primary, #e6e6e6)' }; };

  function Radio(props) {
    return h('label', { style: radioStyle(policy.mode === props.value), onClick: function () { setPolicy({ mode: props.value, prob: policy.prob }); } },
      h('span', {
        style: {
          width: 15, height: 15, borderRadius: '50%', flex: '0 0 auto',
          border: '2px solid ' + (policy.mode === props.value ? '#3ddc97' : 'rgba(140,160,180,.5)'),
          background: policy.mode === props.value ? 'radial-gradient(circle at center, #3ddc97 0 4px, transparent 5px)' : 'transparent'
        }
      }),
      h('span', null, props.title, props.desc ? h('div', { style: hintStyle }, props.desc) : null)
    );
  }

  return h('div', { style: { display: 'flex', flexDirection: 'column' } },
    h('div', { style: rowStyle },
      h('div', { style: { flex: 1 } },
        h('div', { style: labelStyle }, '什么时候长出语音条'),
        h('div', { style: hintStyle }, '默认只有你叫我说话的那一轮才长出「▶ —进度— 0:10」这条；生成过的会一直留在聊天记录里，随时点。'),
        h('div', { style: { marginTop: 8 } },
          h(Radio, { value: 'every', title: '每条回复都自动念' }),
          h(Radio, { value: 'call', title: '我叫你说话的时候', desc: '你的话里出现「说 / 念 / 读 / 听 / 语音」这类词，这一轮才长语音条' }),
          h(Radio, { value: 'prob', title: '按概率', desc: '按概率决定这一轮长不长条子' })
        ),
        policy.mode === 'prob' ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 } },
          h('input', {
            type: 'range', min: 0, max: 100, step: 5, value: policy.prob,
            onChange: function (ev) { setPolicy({ mode: 'prob', prob: Number(ev.target.value) }); },
            style: { flex: 1, accentColor: '#3b82f6' }
          }),
          h('span', { style: { fontSize: 13, width: 42, textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, policy.prob + '%')
        ) : null
      )
    ),
    h('div', { style: rowStyle },
      h('div', { style: { flex: 1 } },
        h('div', { style: labelStyle }, '语音条样式'),
        h('div', { style: hintStyle }, '点下面的样子切换，聊天里所有语音条会立刻变。'),
        h('div', { style: { display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' } },
          LOOKS.map(function (id) {
            var on = look0 === id;
            return h('button', {
              key: id,
              type: 'button',
              onClick: function () { setLook(id); },
              style: {
                padding: '7px 16px', borderRadius: 999, cursor: 'pointer', font: 'inherit', fontSize: 13,
                border: '1px solid ' + (on ? '#3b82f6' : 'rgba(140,160,180,.4)'),
                background: on ? 'rgba(59,130,246,.16)' : 'transparent',
                color: on ? '#5f9cf7' : 'inherit'
              }
            }, LOOK_NAMES[id]);
          })
        )
      )
    ),
    h('div', { style: rowStyle },
      h('div', { style: { flex: 1 } },
        h('div', { style: labelStyle }, '收藏'),
        h('div', { style: hintStyle }, '点语音条右边那颗星就收藏（★ 变金色），再点一下取消。收藏的永不自动清理，也能在语音库里搜到。')
      ),
      h('span', { style: { fontSize: 13, color: '#f5c451' } }, info.pinned + ' 条已收藏')
    ),
    h('div', { style: rowStyle },
      h('div', { style: { flex: 1 } },
        h('div', { style: labelStyle }, '占用的空间'),
        h('div', { style: hintStyle }, '语音库最多留 300 条 / 60MB，超了自动删最老的；收藏的不删。点一下听完就存的临时音频另有缓存上限。'),
        h('div', { style: { fontSize: 13, marginTop: 6, opacity: .8 } }, info.total + ' 条 · ' + MB + 'MB')
      ),
      h('button', {
        type: 'button',
        onClick: clearUnpinned,
        style: { padding: '7px 14px', borderRadius: 8, border: '1px solid rgba(140,160,180,.4)', background: 'transparent', color: 'inherit', cursor: 'pointer', fontSize: 13 }
      }, '清掉没收藏的')
    ),
    h('div', { style: rowStyle },
      h('div', { style: { flex: 1 } },
        h('div', { style: labelStyle }, '语音库'),
        h('div', { style: hintStyle }, '所有说过的句子都能在这儿重听、搜索。')
      ),
      h('a', {
        href: BASE + '/', target: '_blank', rel: 'noreferrer',
        style: { padding: '7px 14px', borderRadius: 8, border: '1px solid rgba(140,160,180,.4)', color: 'inherit', textDecoration: 'none', fontSize: 13 }
      }, '打开')
    ),
    msg ? h('div', { style: { fontSize: 12, opacity: .7, paddingTop: 10 } }, msg) : null
  );
}

// ===================== /行内语音条 =====================

function apply(ctx) {
  try { log('init v47 at=' + Date.now()); } catch (e) {}
  try { loadClipTexts(); } catch (e) {}
  // 1) 消息流里的语音条
  try {
    if (ctx && ctx.slots && typeof ctx.slots.inject === 'function') {
      ctx.slots.inject('conversation.chat.turnTail', function () {
        return ctx.slots.register(
          { name: 'conversation.chat.turnTail', id: 'voice-inchat-inline', order: 10 },
          InlineVoiceBar
        );
      });
    }
  } catch (e) {
    log('slot inject failed ' + (e && e.message));
  }

  // 2) 设置页里的「鲸鲸的嗓子」
  try {
    if (ctx && ctx.slots && typeof ctx.slots.inject === 'function') {
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register(
          { name: 'settings.section', id: 'voice-inchat', order: 60, label: '鲸鲸的嗓子' },
          VoiceSettings
        );
      });
      log('settings.section registered');
    }
  } catch (e) {
    log('settings inject failed ' + (e && e.message));
  }

  // 3) 从服务端同步一遍触发策略
  try { if (typeof window !== 'undefined') syncPolicy(); } catch (e) {}
  try { if (typeof window !== 'undefined') { fetch(BASE + '/voice').then(function (r) { return r.json(); }).then(function (j) { var t = j && j.tune; if (!t) return; var tag = 's' + t.sid + 'p' + t.pitch + 't' + t.tempo + 'g' + t.gain; if (tag !== TUNE_TAG) { TUNE_TAG = tag; try { pinSubs.forEach(function (f) { f(); }); } catch (e) {} } }).catch(function () {}); } } catch (e) {}

  // 4) 右下角小喇叭：按主人要求撤掉了，入口改到设置页
  if (typeof window === 'undefined') return;
  return;
  if (document.getElementById(BTN_ID)) return;

  var since = 0;
  try { since = Number(window.localStorage.getItem(SINCE_KEY) || 0) || 0; } catch (e) { since = 0; }

  var disposed = false;
  var clips = [];          // 全量（面板用）
  var filter = 'all';
  var keyword = '';
  var curId = null;
  var blobCache = {};      // url -> objectURL
  var pendingUrl = null;   // 已备好、等手势的下一句
  var pendingId = null;
  var badge = 0;

  var audio = new Audio();
  audio.preload = 'auto';

  // ---------- 样式 ----------
  if (!document.getElementById(STYLE_ID)) {
    var st = el('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  // ---------- 悬浮按钮 ----------
  var btn = el('button');
  btn.id = BTN_ID;
  btn.title = '鲸鲸说过的话';
  btn.textContent = '🔊';
  var badgeEl = el('span');
  badgeEl.id = 'vi-badge';
  btn.appendChild(badgeEl);
  document.body.appendChild(btn);

  // ---------- 面板 ----------
  var panel = el('div');
  panel.id = PANEL_ID;
  var head = el('div'); head.id = 'vi-head';
  head.appendChild(el('span', null, '鲸鲸说过的话'));
  head.appendChild(el('span', 'sp'));
  var refreshBtn = el('button', null, '↻');
  var closeBtn = el('button', null, '✕');
  head.appendChild(refreshBtn); head.appendChild(closeBtn);

  var search = el('div'); search.id = 'vi-search';
  var input = el('input');
  input.placeholder = '搜一句说过的话…';
  search.appendChild(input);

  var chips = el('div'); chips.id = 'vi-chips';
  var cAll = el('button', 'on', '全部');
  var cPin = el('button', null, '★ 收藏');
  chips.appendChild(cAll); chips.appendChild(cPin);

  var list = el('div'); list.id = 'vi-list';

  panel.appendChild(head); panel.appendChild(search); panel.appendChild(chips); panel.appendChild(list);
  document.body.appendChild(panel);

  // ---------- 播放 ----------
  function setBadge(n) {
    badge = n;
    badgeEl.textContent = n > 9 ? '9+' : String(n);
    badgeEl.style.display = n > 0 ? 'block' : 'none';
  }

  function markPlaying(id) {
    curId = id;
    Array.prototype.forEach.call(list.querySelectorAll('.vi-row'), function (r) {
      r.classList.toggle('on', Number(r.dataset.id) === id);
    });
  }

  audio.addEventListener('timeupdate', function () {
    if (curId == null) return;
    var row = list.querySelector('.vi-row[data-id="' + curId + '"]');
    if (!row) return;
    var fill = row.querySelector('.vi-fill');
    if (fill && audio.duration) fill.style.width = Math.min(100, (audio.currentTime / audio.duration) * 100) + '%';
  });
  audio.addEventListener('ended', function () {
    var row = list.querySelector('.vi-row[data-id="' + curId + '"]');
    if (row) { var f = row.querySelector('.vi-fill'); if (f) f.style.width = '0'; }
    var tri = row && row.querySelector('.vi-tri');
    if (tri) tri.textContent = '▶';
  });

  function playClip(c) {
    // 点一下就播：这是真手势，直接可以 play
    var row = list.querySelector('.vi-row[data-id="' + c.id + '"]');
    var tri = row && row.querySelector('.vi-tri');
    if (curId === c.id && !audio.paused) {
      audio.pause();
      if (tri) tri.textContent = '▶';
      return;
    }
    var url = c.url || ('/a/' + c.id + '.mp3');
    audio.src = BASE + url;
    audio.play().then(function () {
      markPlaying(c.id);
      if (tri) tri.textContent = '❚❚';
      log('panel play ok id=' + c.id);
    }).catch(function (err) {
      log('panel play fail ' + err.name + ' ' + err.message);
    });
  }

  // ---------- 列表 ----------
  function render() {
    list.textContent = '';
    var shown = clips.filter(function (c) {
      if (filter === 'pin' && !c.pin) return false;
      if (keyword && (c.text || '').indexOf(keyword) < 0) return false;
      return true;
    });
    if (!shown.length) {
      var e = el('div', null, keyword ? '没找到这句' : (filter === 'pin' ? '还没有收藏' : '还没说过话'));
      e.id = 'vi-empty';
      list.appendChild(e);
      return;
    }
    shown.slice().reverse().forEach(function (c) {
      var row = el('div', 'vi-row');
      row.dataset.id = c.id;
      if (curId === c.id) row.classList.add('on');
      var bub = el('div', 'vi-bub');
      // 气泡宽度随时长变化，像 QQ 语音条
      var secs = Math.max(1, Math.round((c.ms || 3000) / 1000));
      bub.style.setProperty('--w', Math.min(210, 46 + secs * 11) + 'px');
      bub.appendChild(el('span', 'vi-tri', curId === c.id && !audio.paused ? '❚❚' : '▶'));
      var track = el('div', 'vi-track');
      track.appendChild(el('div', 'vi-fill'));
      bub.appendChild(track);
      bub.appendChild(el('span', 'vi-dur', fmtDur(c.ms)));
      row.appendChild(bub);
      row.appendChild(el('div', 'vi-meta', fmtTime(c.at) + (c.pin ? ' · ★' : '') + ' · ' + (c.text || '').slice(0, 18) + ((c.text || '').length > 18 ? '…' : '')));
      // 长按收藏
      var pressTimer = null;
      function togglePin() {
        var on = !c.pin;
        fetch(BASE + '/pin?id=' + c.id + '&on=' + (on ? '1' : '0'), { method: 'POST' })
          .then(function () { c.pin = on; loadAll(); })
          .catch(function () {});
      }
      row.addEventListener('pointerdown', function () { pressTimer = setTimeout(togglePin, 550); });
      row.addEventListener('pointerup', function () { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } });
      row.addEventListener('pointercancel', function () { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } });
      row.addEventListener('click', function (ev) {
        ev.stopPropagation();
        if (pressTimer === null && ev.detail === 0) return; // 长按后不播
        playClip(c);
      });
      list.appendChild(row);
    });
  }

  function loadAll() {
    fetch(BASE + '/history.json', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) { clips = d.clips || []; render(); })
      .catch(function () {});
  }

  // ---------- 轮询新句子 ----------
  function poll() {
    if (disposed) return;
    fetch(BASE + '/list?since=' + since, { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var news = (d.clips || []);
        if (!news.length) return;
        news.forEach(function (c) {
          since = Math.max(since, c.id);
          try { window.localStorage.setItem(SINCE_KEY, String(since)); } catch (e) {}
        });
        var last = news[news.length - 1];
        pendingId = last.id;
        pendingUrl = BASE + last.url;
        setBadge(badge + news.length);
        loadAll();
        tryPlay();
      })
      .catch(function () {});
  }

  // 自动播：这个页面从没被"真手势"激活过，play() 会被拒。
  // 但每次手势都试一次，页面被激活过之后就能自动播了。
  function tryPlay() {
    if (!pendingUrl) return;
    var u = pendingUrl, id = pendingId;
    pendingUrl = null; pendingId = null;
    audio.src = u;
    audio.play().then(function () {
      markPlaying(id);
      setBadge(0);
      log('auto play ok id=' + id);
    }).catch(function (err) {
      log('auto play rejected ' + err.name + ' id=' + id);
    });
  }

  var GESTURES = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown', 'keyup', 'input', 'beforeinput', 'compositionstart', 'focusin'];
  function onGesture(ev) {
    // 点某一条语音条时不抢：那一下由 playClip 自己播。其余任何手势都算一次解锁机会。
    if (ev && ev.target && ev.target.closest && ev.target.closest('.vi-row')) return;
    tryPlay();
  }
  GESTURES.forEach(function (ev) {
    window.addEventListener(ev, onGesture, { capture: true, passive: true });
  });

  // ---------- 交互 ----------
  btn.addEventListener('click', function (ev) {
    ev.stopPropagation();
    var open = panel.classList.toggle('open');
    if (open) { setBadge(0); loadAll(); }
  });
  closeBtn.addEventListener('click', function () { panel.classList.remove('open'); });
  refreshBtn.addEventListener('click', function () { loadAll(); });
  input.addEventListener('input', function () { keyword = input.value.trim(); render(); });
  cAll.addEventListener('click', function () {
    filter = 'all'; cAll.classList.add('on'); cPin.classList.remove('on'); render();
  });
  cPin.addEventListener('click', function () {
    filter = 'pin'; cPin.classList.add('on'); cAll.classList.remove('on'); render();
  });

  log('init v32 since=' + since);
  loadAll();
  var timer = window.setInterval(poll, 1200);
  poll();

  if (ctx && typeof ctx.effect === 'function') {
    ctx.effect(function () {
      return function () {
        disposed = true;
        window.clearInterval(timer);
        GESTURES.forEach(function (ev) {
          window.removeEventListener(ev, onGesture, { capture: true });
        });
        try { btn.remove(); panel.remove(); } catch (e) {}
      };
    }, 'voice-inchat: poll timer');
  }
}
};
var module = { exports: {} };
__modules["index.js"](require, module, module.exports);
return module.exports; } });
