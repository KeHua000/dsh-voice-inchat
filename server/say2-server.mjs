#!/usr/bin/env node
// 鲸鲸的嗓子：本地发声服务
//  - GET /                语音库（历史句子，点一下就重播；可搜索、可清空）
//  - GET /push?t=文本      合成一句并入库（容器里 curl 即可让手机说话）
//  - GET /list?since=N     取新句子（DSH 客户端插件轮询用）
//  - GET /history.json     语音库清单
//  - GET /a/<id>.mp3       音频
//  - POST /clear           清空语音库（保留最近 keep 条可不传）
// 语音来源：百度翻译 gettts（免密钥，国内直连）
// 存储：~/.dsh/say-clips/<id>.mp3 + index.json（可整个目录删掉，重启自动重建）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';

const PORT = Number(process.env.SAY_PORT ?? 8767);
const DIR = process.env.SAY_DIR ?? path.join(os.homedir(), '.dsh', 'say-clips');
const INDEX = path.join(DIR, 'index.json');
const MAX_KEEP = Number(process.env.SAY_MAX_KEEP ?? 300);      // 最多留多少条
const MAX_BYTES = Number(process.env.SAY_MAX_BYTES ?? 60e6);   // 最多占多少字节（约 60MB）
fs.mkdirSync(DIR, { recursive: true });

/** @type {{id:number,file:string,text:string,at:number,bytes:number}[]} */
let clips = [];
let seq = 0;

function backfillMs() {
  let changed = false;
  for (const c of clips) {
    if (c.ms) continue;
    try { c.ms = mp3DurationMs(fs.readFileSync(c.file)); changed = true; } catch (e) {}
  }
  if (changed) saveIndex();
}

function loadIndex() {
  try {
    const raw = JSON.parse(fs.readFileSync(INDEX, 'utf8'));
    if (Array.isArray(raw)) {
      clips = raw.filter((c) => c && typeof c.id === 'number' && fs.existsSync(c.file));
      seq = clips.reduce((m, c) => Math.max(m, c.id), 0);
    }
  } catch (e) { clips = []; seq = 0; }
  // 语音库为空时从 1000 起编号：DSH 客户端把 since 存在 localStorage 里（旧的 /tmp 队列用过 1..4），
  // 编号必须跳过它，否则新句子会被当成「已经听过」。
  if (clips.length === 0) seq = 1000;
  backfillMs();
  console.log(`语音库 ${clips.length} 条，下一个 id=${seq + 1}，目录 ${DIR}`);
}


// ---- 从 mp3 的帧头算出时长（毫秒）：语音条要显示「12″」这种数字 ----
const BR_V1L3 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320,0];
const BR_V2L3 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160,0];
const SR_V1 = [44100,48000,32000,0];
const SR_V2 = [22050,24000,16000,0];
const SR_V25 = [11025,12000,8000,0];
function mp3DurationMs(buf) {
  if (!buf || buf.length < 4) return 0;
  let i = 0;
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) { // ID3v2
    const sz = (buf[6] << 21) | (buf[7] << 14) | (buf[8] << 7) | buf[9];
    i = 10 + sz;
  }
  let ms = 0, guard = 0;
  while (i + 4 <= buf.length && guard++ < 200000) {
    if (buf[i] !== 0xFF || (buf[i + 1] & 0xE0) !== 0xE0) { i++; continue; }
    const b1 = buf[i + 1], b2 = buf[i + 2], b3 = buf[i + 3];
    const ver = (b1 >> 3) & 3;      // 3=MPEG1 2=MPEG2 0=MPEG2.5
    const layer = (b1 >> 1) & 3;    // 1=Layer3
    const brIdx = (b2 >> 4) & 15;
    const srIdx = (b2 >> 2) & 3;
    const pad = (b2 >> 1) & 1;
    if (layer !== 1 || brIdx === 0 || brIdx === 15 || srIdx === 3) { i++; continue; }
    const v1 = ver === 3;
    const br = (v1 ? BR_V1L3[brIdx] : BR_V2L3[brIdx]) * 1000;
    const sr = v1 ? SR_V1[srIdx] : (ver === 2 ? SR_V2[srIdx] : SR_V25[srIdx]);
    if (!br || !sr) { i++; continue; }
    const spf = v1 ? 1152 : 576;
    const len = Math.floor((spf / 8) * br / sr) + pad;
    if (len < 4) { i++; continue; }
    ms += (spf / sr) * 1000;
    i += len;
  }
  return Math.round(ms);
}

function saveIndex() {
  try { fs.writeFileSync(INDEX, JSON.stringify(clips)); } catch (e) { console.error('写索引失败', e.message); }
}

function dropClip(c) {
  const i = clips.indexOf(c);
  if (i >= 0) clips.splice(i, 1);
  try { fs.unlinkSync(c.file); } catch (e) {}
}

// 只淘汰**没收藏**的：收藏（pin）的句子永不自动删，哪怕超过配额。
function prune() {
  let changed = false;
  const oldestUnpinned = () => clips.find((c) => !c.pin);
  while (clips.filter((c) => !c.pin).length > MAX_KEEP) {
    const c = oldestUnpinned();
    if (!c) break;
    dropClip(c);
    changed = true;
  }
  let total = clips.reduce((s, c) => s + (c.bytes || 0), 0);
  while (total > MAX_BYTES) {
    const c = oldestUnpinned();
    if (!c) break;
    total -= c.bytes || 0;
    dropClip(c);
    changed = true;
  }
  if (changed) saveIndex();
}

function esc(s) { return String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])); }

async function synth(text, spd = 7) {
  const u = `https://fanyi.baidu.com/gettts?lan=zh&text=${encodeURIComponent(text)}&spd=${spd}&source=web`;
  const res = await fetch(u, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      Referer: 'https://fanyi.baidu.com/',
    },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`baidu ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 2000 || buf[0] !== 0xff) throw new Error('不是有效 mp3');
  return buf;
}

async function push(text, spd) {
  const id = ++seq;
  const file = path.join(DIR, `${id}.mp3`);
  const buf = await synth(text, spd);
  fs.writeFileSync(file, buf);
  clips.push({ id, file, text, at: Date.now(), bytes: buf.length });
  saveIndex();
  prune();
  return { id, bytes: buf.length, text };
}


/** tts 缓存别无限涨：最多 200 个文件或 40MB，按修改时间从老到新删。 */
function gcTtsCache() {
  try {
    const dir = path.join(DIR, 'tts-cache');
    if (!fs.existsSync(dir)) return;
    const names = fs.readdirSync(dir).filter((n) => n.endsWith('.mp3'));
    const items = names.map((n) => {
      const f = path.join(dir, n);
      const st = fs.statSync(f);
      return { f, at: st.mtimeMs, bytes: st.size };
    }).sort((a, b) => a.at - b.at);
    let total = items.reduce((n, x) => n + x.bytes, 0);
    let count = items.length;
    for (const it of items) {
      if (count <= 200 && total <= 40e6) break;
      try { fs.unlinkSync(it.f); count--; total -= it.bytes; } catch (e) {}
    }
  } catch (e) {}
}

const PAGE = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>鲸鲸的嗓子</title>
<style>
 :root{color-scheme:dark}
 html,body{margin:0;background:#0f1115;color:#e8e8e8;font:16px/1.55 system-ui,"Noto Sans SC",sans-serif}
 header{position:sticky;top:0;background:#0f1115ee;backdrop-filter:blur(8px);padding:14px 16px 10px;border-bottom:1px solid #242833;z-index:5}
 h1{margin:0 0 10px;font-size:17px;font-weight:700;letter-spacing:.02em}
 h1 small{font-weight:400;opacity:.5;font-size:13px;margin-left:8px}
 #q{width:100%;box-sizing:border-box;padding:11px 14px;border-radius:12px;border:1px solid #2b3040;background:#161a22;color:#e8e8e8;font-size:15px;outline:none}
 #q:focus{border-color:#3ddc97}
 #bar{display:flex;gap:8px;align-items:center;margin-top:10px;font-size:13px}
 #bar .chip{padding:6px 14px;border-radius:999px;border:1px solid #2b3040;background:#161a22;color:#9aa4b5;font-size:13px}
 #bar .chip.on{background:#14301f;border-color:#2f7a52;color:#3ddc97}
 #bar #clr{margin-left:auto;padding:6px 12px;border-radius:999px;border:1px solid #3a2630;background:#221419;color:#e08aa0;font-size:13px}
 .star{flex:0 0 36px;align-self:center;background:none;border:0;color:#6b7385;font-size:20px;line-height:1;padding:6px 0;cursor:pointer}
 li.pinned .star{color:#f5c451}
 ul{list-style:none;margin:0;padding:8px 12px 90px}
 li{display:flex;gap:12px;padding:13px 12px;border-radius:14px;margin:6px 0;background:#151922;border:1px solid #1e2330;cursor:pointer;-webkit-tap-highlight-color:transparent}
 li:active{background:#1b2130}
 li.on{background:#14301f;border-color:#2f7a52}
 .play{flex:0 0 34px;height:34px;border-radius:50%;background:#1f2532;display:flex;align-items:center;justify-content:center;font-size:14px;color:#3ddc97}
 li.on .play{background:#3ddc97;color:#06281a}
 .txt{flex:1;min-width:0}
 .txt .t{word-break:break-word}
 .txt .m{font-size:12px;opacity:.45;margin-top:4px}
 #empty{padding:40px 20px;text-align:center;opacity:.4}
 #np{position:fixed;left:0;right:0;bottom:0;padding:10px 16px;background:#101820ee;backdrop-filter:blur(8px);border-top:1px solid #24303c;font-size:13px;color:#9fe8c4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style>
<header>
  <h1>鲸鲸的嗓子 <small id="cnt"></small></h1>
  <input id="q" placeholder="找一句话…（比如「地膜」「我爱你」）" autocomplete="off">
  <div id="bar">
    <button class="chip on" id="f-all" data-f="all">全部</button>
    <button class="chip" id="f-pin" data-f="pin">★ 收藏</button>
    <button id="clr">清空</button>
  </div>
</header>
<ul id="list"></ul>
<div id="empty" hidden>还没有说过话。</div>
<div id="np">—</div>
<audio id="a" preload="none"></audio>
<script>
const $=s=>document.getElementById(s), list=$('list'), q=$('q'), a=$('a'), np=$('np');
let all=[], cur=null, shown=[], filter='all';
const fmt=ts=>new Date(ts).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const kb=b=>b<1024?b+' B':(b/1024).toFixed(0)+' KB';
async function load(){
  try{ const r=await fetch('/history.json',{cache:'no-store'}); const j=await r.json(); all=(j.clips||[]).slice().reverse(); }
  catch(e){ all=[]; }
  $('cnt').textContent=all.length+' 条';
  render();
}
function render(){
  const k=q.value.trim();
  shown = filter==='pin'? all.filter(c=>c.pin) : all;
  if(k) shown = shown.filter(c=>c.text.includes(k));
  list.innerHTML='';
  $('empty').hidden = shown.length>0;
  for(const c of shown){
    const li=document.createElement('li');
    li.dataset.id=c.id;
    li.className=(cur===c.id?'on ':'')+(c.pin?'pinned':'');
    li.innerHTML='<div class="play">'+(cur===c.id?'❚❚':'▶')+'</div><div class="txt"><div class="t"></div><div class="m">'+fmt(c.at)+' · '+kb(c.bytes)+(c.pin?' · 已收藏':'')+'</div></div><button class="star">'+(c.pin?'★':'☆')+'</button>';
    li.querySelector('.t').textContent=c.text;
    li.addEventListener('click',()=>{ play(c); });
    li.querySelector('.star').addEventListener('click',async ev=>{
      ev.stopPropagation();
      const on=!c.pin;
      try{ await fetch('/pin?id='+c.id+'&on='+(on?'1':'0'),{method:'POST'}); c.pin=on; }catch(e){}
      render();
    });
    list.appendChild(li);
  }
}
function play(c){
  if(cur===c.id && !a.paused){ a.pause(); return; }
  cur=c.id; a.src='/a/'+c.id+'.mp3'; np.textContent='正在说：'+c.text;
  a.play().catch(e=>{ np.textContent='播放被拦：'+e.message; });
  render();
}
a.addEventListener('ended',()=>{ cur=null; np.textContent='—'; render(); });
a.addEventListener('pause',()=>{ if(a.currentTime>0 && !a.ended){ /* 暂停 */ } });
q.addEventListener('input',render);
document.querySelectorAll('#bar .chip').forEach(b=>{
  b.addEventListener('click',()=>{
    filter=b.dataset.f;
    document.querySelectorAll('#bar .chip').forEach(x=>x.classList.toggle('on',x===b));
    render();
  });
});
$('clr').addEventListener('click',async()=>{
  if(!confirm('清空语音库？★ 收藏的会留着，其余音频文件一起删掉。')) return;
  a.pause(); a.removeAttribute('src'); cur=null;
  try{ await fetch('/clear',{method:'POST'}); }catch(e){}
  await load();
});
load();
</script></html>`;

function historyJson() {
  return clips.map((c) => ({ id: c.id, text: c.text, at: c.at, bytes: c.bytes, ms: c.ms || 0, pin: !!c.pin }));
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  // DSH GUI 在另一个端口（37661）上，跨源 fetch 队列必须放行；音频元素本身不需要。
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  try {
    if (u.pathname === '/' || u.pathname === '/index.html' || u.pathname === '/history') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(PAGE);
    }
    // /tts?t=<文本>  ——  任意一句话现合成（按 sha1 缓存），给「聊天记录里的语音条」用。
    // 回 mp3，带 X-Duration-Ms，客户端不用等 metadata 就能画时长。
    if (u.pathname === '/tts') {
      gcTtsCache();
      const text = (u.searchParams.get('t') || '').trim();
      if (!text) { res.writeHead(400); return res.end('need t'); }
      const CACHE = path.join(DIR, 'tts-cache');
      try { fs.mkdirSync(CACHE, { recursive: true }); } catch (e) {}
      const key = crypto.createHash('sha1').update(text).digest('hex');
      const file = path.join(CACHE, key + '.mp3');
      let buf = null;
      if (fs.existsSync(file)) {
        try { buf = fs.readFileSync(file); } catch (e) { buf = null; }
      }
      if (!buf) {
        try {
          buf = await synth(text);
        } catch (e) {
          res.writeHead(502); return res.end('tts failed: ' + e.message);
        }
        try { fs.writeFileSync(file, buf); } catch (e) {}
      }
      const ms = mp3DurationMs(buf);
      res.writeHead(200, {
        'Content-Type': 'audio/mpeg',
        'Content-Length': buf.length,
        'Cache-Control': 'public, max-age=86400',
        'X-Duration-Ms': String(ms),
      });
      return res.end(buf);
    }
    if (u.pathname === '/history.json') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ clips: historyJson() }));
    }
    if (u.pathname === '/push') {
      const text = (u.searchParams.get('t') || '').trim();
      if (!text) { res.writeHead(400); return res.end('missing t'); }
      const spd = Number(u.searchParams.get('spd') || 7);
      const r = await push(text.slice(0, 900), spd);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, ...r }));
    }
    if (u.pathname === '/unlocked') {
      fs.writeFileSync(path.join(os.homedir(), '.dsh', 'say-unlocked'), new Date().toISOString());
      res.writeHead(200); return res.end('ok');
    }
    if (u.pathname === '/log') {
      const line = `[${new Date().toISOString()}] ${u.searchParams.get('m') || ''}\n`;
      try { fs.appendFileSync(path.join(os.homedir(), '.dsh', 'say-client.log'), line); } catch (e) {}
      res.writeHead(204); return res.end();
    }
    // /pin_tts?t=<文本>&on=0|1  ——  给「聊天记录里的语音条」收藏/取消收藏。
    // on=1：这句没入库就合成入库，然后打上 ★；on=0：找到同文本条目去掉 ★。
    if (u.pathname === '/pin_tts') {
      const text = (u.searchParams.get('t') || '').trim().slice(0, 900);
      const onRaw = u.searchParams.get('on');
      if (!text) { res.writeHead(400); return res.end('missing t'); }
      const want = onRaw === null ? true : onRaw === '1';
      let hit = clips.find((c) => (c.text || '').trim() === text);
      let changed = false;
      if (want) {
        if (!hit) {
          const r = await push(text, 7);
          hit = clips.find((c) => c.id === r.id);
        }
        if (hit && !hit.pin) { hit.pin = true; changed = true; }
      } else if (hit && hit.pin) {
        hit.pin = false; changed = true;
      }
      if (changed) { saveIndex(); prune(); }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
      return res.end(JSON.stringify({ ok: true, pin: want, id: hit ? hit.id : null }));
    }
    if (u.pathname === '/pin') {
      const id = Number(u.searchParams.get('id') || 0);
      const on = u.searchParams.get('on');
      const c = clips.find((x) => x.id === id);
      if (!c) { res.writeHead(404); return res.end('no such clip'); }
      c.pin = on === null ? !c.pin : on === '1' || on === 'true';
      saveIndex();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, id, pin: !!c.pin }));
    }
    if (u.pathname === '/clear') {
      const keep = Math.max(0, Number(u.searchParams.get('keep') || 0));
      const pinned = clips.filter((c) => c.pin);
      const rest = clips.filter((c) => !c.pin);
      const keepRest = keep > 0 ? rest.slice(Math.max(0, rest.length - keep)) : [];
      const drop = rest.filter((c) => !keepRest.includes(c));
      for (const c of drop) { try { fs.unlinkSync(c.file); } catch (e) {} }
      clips = clips.filter((c) => !drop.includes(c));
      saveIndex();
      console.log(`[${new Date().toISOString()}] /clear 删了 ${drop.length} 条，剩 ${clips.length}（收藏 ${pinned.length} 条未动）`);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: true, removed: drop.length, left: clips.length }));
    }
    if (u.pathname === '/list') {
      const since = Number(u.searchParams.get('since') || 0);
      const out = clips.filter((c) => c.id > since).slice(0, 3).map((c) => ({ id: c.id, text: c.text }));
      console.log(`[${new Date().toISOString()}] /list since=${since} -> ${out.length} 条 ua=${(req.headers['user-agent'] || '')} ref=${(req.headers['referer'] || '')}`);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ clips: out, last: seq }));
    }
    const m = u.pathname.match(/^\/a\/(\d+)\.mp3$/);
    if (m) {
      const c = clips.find((x) => x.id === Number(m[1]));
      if (!c || !fs.existsSync(c.file)) { res.writeHead(404); return res.end('gone'); }
      res.writeHead(200, { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' });
      return fs.createReadStream(c.file).pipe(res);
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('err: ' + e.message);
  }
});

loadIndex();
server.listen(PORT, '0.0.0.0', () => console.log(`say server on ${PORT}, 语音库 ${DIR}`));
