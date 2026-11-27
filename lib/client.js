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
var BASE = 'http://127.0.0.1:8768';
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
  s = s.replace(/`([^`]*)`/g, '$1');
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  s = s.replace(/^\s{0,3}>\s?/gm, '');
  s = s.replace(/^\s{0,3}[-*+]\s+/gm, '');
  s = s.replace(/[*_~]{1,3}/g, '');
  s = s.replace(/\|/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s.slice(0, 400);
}

// 全文一个 audio 实例：一次只播一条，切走就换 src
var sharedAudio = null;
var audioListeners = new Set();
function getAudio() {
  if (sharedAudio) return sharedAudio;
  sharedAudio = new Audio();
  sharedAudio.preload = 'auto';
  ['timeupdate', 'play', 'pause', 'ended', 'loadedmetadata', 'durationchange'].forEach(function (ev) {
    sharedAudio.addEventListener(ev, function () {
      audioListeners.forEach(function (fn) { try { fn(); } catch (e) {} });
    });
  });
  return sharedAudio;
}

// ---------- 策略：每条 / 主人叫 / 概率 ----------
var POLICY_KEY = 'voice-inchat-policy';
var policySubs = new Set();
var CALL_WORDS = /说一?句|说说|说话|念|读|听|语音|声音|讲一?下|唱/;

function getPolicy() {
  try {
    var p = JSON.parse(localStorage.getItem(POLICY_KEY) || '{}') || {};
    return { mode: (p.mode === 'every' || p.mode === 'prob' || p.mode === 'call') ? p.mode : 'call', prob: (typeof p.prob === 'number' && p.prob >= 0 && p.prob <= 100) ? p.prob : 30 };
  } catch (e) { return { mode: 'call', prob: 30 }; }
}
function setPolicy(next) {
  var p = { mode: next.mode, prob: next.prob };
  try { localStorage.setItem(POLICY_KEY, JSON.stringify(p)); } catch (e) {}
  policySubs.forEach(function (fn) { try { fn(); } catch (e) {} });
  log('policy ' + p.mode + ' ' + p.prob + '%');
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

// 收藏状态：同文本共享一份内存表
var PIN_MAP = {};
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
      return out.join('\n');
    } catch (e) { return ''; }
  }) : '';

  // 最后一条用户消息：判断「主人叫」用
  var lastUser = useChat ? useChat(function (snapshot) {
    try {
      var store = snapshot.nodes;
      var list = [];
      if (store && typeof store.forEach === 'function') store.forEach(function (v) { list.push(v); });
      for (var i = list.length - 1; i >= 0; i--) {
        var n = list[i];
        if (!n || n.kind !== 'user') continue;
        var d = n.data || {};
        if (typeof d.text === 'string') return d.text;
        var blocks = d.blocks || [];
        var parts = [];
        for (var j = 0; j < blocks.length; j++) {
          var b = blocks[j];
          if (b && typeof b.text === 'string') parts.push(b.text);
          else if (b && b.kind === 'text' && b.text) parts.push(b.text);
        }
        if (parts.length) return parts.join(' ');
        if (d.message && typeof d.message.text === 'string') return d.message.text;
        return '';
      }
      return '';
    } catch (e) { return ''; }
  }) : '';

  var speak = React.useMemo(function () { return speakable(text); }, [text]);
  var policy = usePolicy();

  var st = React.useState(0);
  var setTick = st[1];
  React.useEffect(function () {
    var fn = function () { setTick(function (x) { return x + 1; }); };
    audioListeners.add(fn);
    pinSubs.add(fn);
    return function () { audioListeners.delete(fn); pinSubs.delete(fn); };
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

  // 这一条要不要出声：按策略定，且同一条（同 turn + 同策略）结果稳定，不会闪
  var show = React.useMemo(function () {
    if (!speak) return false;
    if (policy.mode === 'every') return true;
    if (policy.mode === 'prob') return Math.random() * 100 < policy.prob;
    return CALL_WORDS.test(String(lastUser || ''));
  }, [speak, policy.mode, policy.prob, lastUser]);

  if (!speak || !show) return null;

  var url = BASE + '/tts?t=' + encodeURIComponent(speak);
  var a = getAudio();
  var mine = !!(a.src && url && a.src.indexOf(url) >= 0);
  var playing = mine && !a.paused;
  var progress = (playing && a.duration) ? (a.currentTime / a.duration) : 0;
  var secs = Math.max(1, Math.round((speak.length * 200 + 600) / 1000));
  var pinned = !!PIN_MAP[speak];

  // 长按 550ms = 收藏/取消收藏；长按之后顺手把这次点击吃掉，别又播一遍
  var pressTimer = React.useRef(null);
  var ateClick = React.useRef(false);

  function onDown(ev) {
    ateClick.current = false;
    try { ev.currentTarget.setPointerCapture && ev.currentTarget.setPointerCapture(ev.pointerId); } catch (e) {}
    pressTimer.current = setTimeout(function () {
      ateClick.current = true;
      pressTimer.current = null;
      requestPin(speak, !pinned);
    }, 550);
  }
  function onUp() {
    if (pressTimer.current) { clearTimeout(pressTimer.current); pressTimer.current = null; }
  }

  function onClick(ev) {
    ev.stopPropagation();
    if (ateClick.current) { ateClick.current = false; return; }
    if (pressTimer.current) { clearTimeout(pressTimer.current); pressTimer.current = null; }
    if (!url) return;
    if (playing) { a.pause(); return; }
    if (mine && a.currentTime > 0 && (!a.duration || a.currentTime < a.duration - 0.05)) {
      try { a.play(); } catch (e) {}   // 续播
      return;
    }
    // 关键：src 与 play() 必须在手势的同一个 task 里同步做完，不能 await
    a.src = url;
    try { a.currentTime = 0; } catch (e) {}
    var p = a.play();
    if (p && p.catch) p.catch(function (err) { log('inline play rejected ' + err.name + ' ' + err.message); });
  }

  return h('div', {
    className: 'vi-inline',
    style: { display: 'flex', alignItems: 'center', gap: 6, margin: '8px 0 2px' }
  },
    h('button', {
      type: 'button',
      onClick: onClick,
      onPointerDown: onDown,
      onPointerUp: onUp,
      onPointerCancel: onUp,
      onPointerLeave: onUp,
      onContextMenu: function (ev) { ev.preventDefault(); },
      title: (pinned ? '已收藏 · ' : '') + speak.slice(0, 60) + '（长按可收藏）',
      'aria-label': '播放这条语音',
      style: {
        display: 'flex', alignItems: 'center', gap: 8, height: 34, padding: '0 12px',
        borderRadius: 17, cursor: 'pointer', maxWidth: '100%', WebkitUserSelect: 'none', userSelect: 'none',
        WebkitTouchCallout: 'none', touchAction: 'manipulation',
        border: '1px solid ' + (playing ? '#2f7a52' : pinned ? 'rgba(245,196,81,.55)' : 'rgba(140,160,180,.32)'),
        background: playing ? '#1f6b4a' : 'rgba(140,160,180,.13)',
        color: '#dfe7ef', font: 'inherit'
      }
    },
      h('span', { style: { fontSize: 12, width: 12, textAlign: 'center', opacity: .95 } }, playing ? '\u275a\u275a' : '\u25b6'),
      h('span', { style: { display: 'flex', alignItems: 'center', gap: 2, height: 18, width: Math.min(160, 30 + secs * 3) } },
        bars.map(function (v, i) {
          var on = progress > (i + 0.5) / bars.length;
          return h('i', {
            key: i,
            style: {
              display: 'block', width: 2, height: Math.round(6 + v * 12), borderRadius: 1,
              background: on ? '#3ddc97' : 'rgba(220,235,250,.4)'
            }
          });
        })
      ),
      h('span', { style: { fontSize: 12, opacity: .78, fontVariantNumeric: 'tabular-nums' } }, secs + '\u2033')
    ),
    pinned ? h('span', { style: { fontSize: 12, color: '#f5c451', lineHeight: '34px' } }, '\u2605') : null
  );
}

// ---------- 设置页：鲸鲸的嗓子 ----------
function VoiceSettings() {
  var policy = usePolicy();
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
        h('div', { style: labelStyle }, '语音条出现时机'),
        h('div', { style: hintStyle }, '语音条=每条回复下面那条「▶ ─波形─ 10″」，点一下播。'),
        h('div', { style: { marginTop: 8 } },
          h(Radio, { value: 'every', title: '每条回复都带' }),
          h(Radio, { value: 'call', title: '主人叫的时候才带', desc: '你的话里出现「说 / 念 / 读 / 听 / 语音」这类词时才出现' }),
          h(Radio, { value: 'prob', title: '按概率出现', desc: '随机，抽中才出现' })
        ),
        policy.mode === 'prob' ? h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 } },
          h('input', {
            type: 'range', min: 0, max: 100, step: 5, value: policy.prob,
            onChange: function (ev) { setPolicy({ mode: 'prob', prob: Number(ev.target.value) }); },
            style: { flex: 1, accentColor: '#3ddc97' }
          }),
          h('span', { style: { fontSize: 13, width: 42, textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, policy.prob + '%')
        ) : null
      )
    ),
    h('div', { style: rowStyle },
      h('div', { style: { flex: 1 } },
        h('div', { style: labelStyle }, '收藏'),
        h('div', { style: hintStyle }, '长按消息下面的语音条即可收藏/取消收藏。收藏的永不自动清理，也能在语音库里搜到。')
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

  // 3) 右下角小喇叭：按主人要求撤掉了，入口改到设置页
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

  log('init v9 since=' + since);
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
