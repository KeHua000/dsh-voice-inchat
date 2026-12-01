// 服务端的一半：浏览器侧只挂一条隐藏音轨，这里负责把发声服务活着。
//
// 为什么放在宿主进程里：proot / 容器里独立 setsid 出去的 node 会被系统按内存回收，
// 宿主（dsh web）活着的时候用 ctx.effect 起子进程 + 定时探活，死了就拉起来。
//
// 两种用法都认：
//   1) 你有自己的发声服务，直接跑在 VOICE_INCHAT_URL 上 —— 这里只探活，不拉进程；
//   2) 你的发声服务就是个本地脚本 —— 把它的目录给 VOICE_INCHAT_ENGINE，这里负责拉起和看住。
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'dsh-voice-inchat'
export const inject = []

const BASE = (process.env.VOICE_INCHAT_URL || 'http://127.0.0.1:8768').replace(/\/+$/, '')
const ENGINE_DIR = process.env.VOICE_INCHAT_ENGINE || path.join(os.homedir(), '.dsh', 'say2')
const ENTRY = process.env.VOICE_INCHAT_ENTRY || 'server.mjs'
const LOG = process.env.VOICE_INCHAT_LOG || path.join(os.homedir(), '.dsh', 'voice-inchat.log')
const PROBE_MS = Number(process.env.VOICE_INCHAT_PROBE_MS || 60_000)

function log(line) {
  try { fs.appendFileSync(LOG, '[' + new Date().toISOString() + '] ' + line + '\n') } catch {}
}

function probe() {
  return fetch(BASE + '/voice', { signal: AbortSignal.timeout(9000) })
    .then((r) => r.ok)
    .catch(() => false)
}

function engineEntry() {
  const file = path.join(ENGINE_DIR, ENTRY)
  try { return fs.statSync(file).isFile() ? file : null } catch { return null }
}

export function apply(ctx) {
  let child = null
  let timer = null
  let busy = false
  let announced = false

  function spawnEngine(entry) {
    let out = null
    try { out = fs.openSync(LOG, 'a') } catch {}
    child = spawn(process.execPath, [path.basename(entry)], {
      cwd: path.dirname(entry),
      detached: false,
      stdio: ['ignore', out ?? 'ignore', out ?? 'ignore'],
      env: { ...process.env, SAY_PORT: new URL(BASE).port || '8768' },
    })
    child.on('exit', (code, sig) => { log('发声服务退出 code=' + code + ' sig=' + sig) })
    child.on('error', (e) => log('发声服务拉起失败 ' + (e && e.message)))
    log('已拉起发声服务 pid=' + (child && child.pid) + ' entry=' + entry)
  }

  async function tick() {
    if (busy) return
    busy = true
    try {
      if (await probe()) { announced = true; return }
      const entry = engineEntry()
      if (!entry) {
        // 没有可拉起的引擎：不假装能出声，只在日志里说一次。
        if (!announced) {
          announced = true
          log('探活失败且没有引擎可拉起：' + BASE + '（设 VOICE_INCHAT_ENGINE 指向自己的服务目录）')
        }
        return
      }
      log('探活失败，重启发声服务')
      try { if (child && child.exitCode === null) child.kill('SIGTERM') } catch {}
      spawnEngine(entry)
      await new Promise((r) => setTimeout(r, 4000))
      log('重启后探活 ' + ((await probe()) ? 'ok' : '仍失败'))
    } finally {
      busy = false
    }
  }

  // 宿主刚起来时先看一眼：活着就不重复起
  setTimeout(() => { tick() }, 5000).unref?.()
  timer = setInterval(() => { tick() }, PROBE_MS)
  timer.unref?.()

  ctx.effect(() => () => {
    if (timer) clearInterval(timer)
    try { if (child && child.exitCode === null) child.kill('SIGTERM') } catch {}
  }, 'voice-inchat: 发声服务守护')
}
