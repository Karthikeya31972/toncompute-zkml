#!/usr/bin/env node
/**
 * Zero-dependency live QA verification script for TONCompute zkML.
 * Exercises backend health/metrics/leaderboard/WebSocket and frontend manifest/icon.
 *
 * Usage:
 *   node scripts/qa-live.mjs [--api https://api.yourdomain.com] [--app https://app.yourdomain.com] [--ws wss://api.yourdomain.com]
 */

import { createHash, randomBytes } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'

const REQUEST_TIMEOUT_MS = 8_000
const WS_STABILITY_MS = 350

function parseArgs(argv) {
  let api = 'http://127.0.0.1:5000'
  let app = 'http://localhost:3000'
  let ws = ''

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--api' && argv[i + 1]) {
      api = argv[++i]
    } else if (arg === '--app' && argv[i + 1]) {
      app = argv[++i]
    } else if (arg === '--ws' && argv[i + 1]) {
      ws = argv[++i]
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/qa-live.mjs [--api <url>] [--app <url>] [--ws <url>]')
      process.exit(0)
    }
  }

  const cleanApi = api.replace(/\/+$/, '')
  const cleanApp = app.replace(/\/+$/, '')
  const derivedWs = ws ? ws.replace(/\/+$/, '') : cleanApi.replace(/^http(s?):/, 'ws$1:')

  return { api: cleanApi, app: cleanApp, ws: derivedWs }
}

async function fetchWithTimeout(url) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  return response
}

function checkWsBuiltin(wsUrl) {
  return new Promise((resolve, reject) => {
    const WS = globalThis.WebSocket
    const socket = new WS(wsUrl)
    let settled = false
    let openTimer

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try {
        socket.close()
      } catch {}
      reject(new Error(`WebSocket handshake timed out after ${REQUEST_TIMEOUT_MS}ms`))
    }, REQUEST_TIMEOUT_MS)

    socket.onopen = () => {
      openTimer = setTimeout(() => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        socket.close(1000, 'qa-live complete')
        resolve(`Connected cleanly via native WebSocket to ${wsUrl}`)
      }, WS_STABILITY_MS)
    }

    socket.onerror = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearTimeout(openTimer)
      reject(new Error(`WebSocket error connecting to ${wsUrl}`))
    }

    socket.onclose = (event) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      clearTimeout(openTimer)
      reject(new Error(`WebSocket closed immediately (code=${event.code})`))
    }
  })
}

function checkWsRfc6455(wsUrl) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(wsUrl)
    const isSecure = parsed.protocol === 'wss:'
    const transport = isSecure ? https : http
    const key = randomBytes(16).toString('base64')
    const expectedAccept = createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64')

    let settled = false
    const req = transport.request({
      host: parsed.hostname,
      port: parsed.port || (isSecure ? 443 : 80),
      path: `${parsed.pathname || '/'}${parsed.search || ''}`,
      method: 'GET',
      timeout: REQUEST_TIMEOUT_MS,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': key,
      },
    })

    req.on('upgrade', (res, socket) => {
      const accept = res.headers['sec-websocket-accept']
      if (accept !== expectedAccept) {
        if (!settled) {
          settled = true
          socket.destroy()
          reject(new Error('Invalid Sec-WebSocket-Accept header'))
        }
        return
      }

      let closedEarly = false
      socket.once('close', () => {
        closedEarly = true
        if (!settled) {
          settled = true
          reject(new Error('WebSocket TCP socket closed immediately after upgrade'))
        }
      })

      setTimeout(() => {
        if (settled || closedEarly) return
        settled = true
        socket.end()
        resolve(`HTTP 101 Switching Protocols verified on ${wsUrl}`)
      }, WS_STABILITY_MS)
    })

    req.on('response', (res) => {
      if (!settled) {
        settled = true
        res.resume()
        reject(new Error(`Expected HTTP 101 upgrade, received HTTP ${res.statusCode}`))
      }
    })

    req.on('timeout', () => {
      if (!settled) {
        settled = true
        req.destroy()
        reject(new Error(`WebSocket handshake timed out after ${REQUEST_TIMEOUT_MS}ms`))
      }
    })

    req.on('error', (error) => {
      if (!settled) {
        settled = true
        reject(new Error(`WebSocket connection failed: ${error.message}`))
      }
    })

    req.end()
  })
}

async function main() {
  const { api, app, ws } = parseArgs(process.argv.slice(2))

  const checks = [
    {
      name: 'Backend Health',
      run: async () => {
        const res = await fetchWithTimeout(`${api}/health`)
        if (res.status !== 200) throw new Error(`Expected 200, got HTTP ${res.status}`)
        return `HTTP 200 (${api}/health)`
      },
    },
    {
      name: 'Prometheus Metrics',
      run: async () => {
        const res = await fetchWithTimeout(`${api}/metrics`)
        if (res.status !== 200) throw new Error(`Expected 200, got HTTP ${res.status}`)
        const text = await res.text()
        for (const metric of [
          'marketplace_connected_nodes_total',
          'marketplace_tasks_in_queue_total',
          'marketplace_escrow_release_success_rate',
        ]) {
          if (!text.includes(metric)) throw new Error(`Missing metric ${metric}`)
        }
        return 'HTTP 200 with all 3 marketplace metrics'
      },
    },
    {
      name: 'Leaderboard API',
      run: async () => {
        const res = await fetchWithTimeout(`${api}/api/leaderboard`)
        if (res.status !== 200) throw new Error(`Expected 200, got HTTP ${res.status}`)
        const data = await res.json()
        if (!Array.isArray(data)) throw new Error('Expected JSON array response')
        return `HTTP 200 (${data.length} nodes)`
      },
    },
    {
      name: 'TON Connect Manifest',
      run: async () => {
        const res = await fetchWithTimeout(`${app}/tonconnect-manifest.json`)
        if (res.status !== 200) throw new Error(`Expected 200, got HTTP ${res.status}`)
        const cors = res.headers.get('access-control-allow-origin')
        if (!cors) throw new Error('Missing Access-Control-Allow-Origin header')
        const manifest = await res.json()
        for (const field of ['url', 'name', 'iconUrl']) {
          if (typeof manifest?.[field] !== 'string' || !manifest[field].trim()) {
            throw new Error(`Manifest missing non-empty "${field}"`)
          }
        }
        return `HTTP 200 (CORS: ${cors}, url: ${manifest.url})`
      },
    },
    {
      name: 'App PNG Icon',
      run: async () => {
        const res = await fetchWithTimeout(`${app}/apple-icon.png`)
        if (res.status !== 200) throw new Error(`Expected 200, got HTTP ${res.status}`)
        const ct = (res.headers.get('content-type') || '').toLowerCase()
        if (!ct.includes('image/png')) throw new Error(`Expected image/png, got "${ct || 'none'}"`)
        await res.arrayBuffer()
        return `HTTP 200 (${ct})`
      },
    },
    {
      name: 'WebSocket Handshake',
      run: () => (typeof globalThis.WebSocket === 'function' ? checkWsBuiltin(ws) : checkWsRfc6455(ws)),
    },
  ]

  const results = []
  for (const check of checks) {
    try {
      const detail = await check.run()
      results.push({ name: check.name, ok: true, detail })
    } catch (error) {
      results.push({
        name: check.name,
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      })
    }
  }

  console.log(`\nTONCompute Live QA (${api} | ${app} | ${ws})\n`)
  const nameWidth = Math.max(...results.map((r) => r.name.length), 10)
  for (const row of results) {
    const tag = row.ok ? 'PASS' : 'FAIL'
    console.log(`[${tag}] ${row.name.padEnd(nameWidth)}  ${row.detail}`)
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed.`)
  if (failed.length > 0) {
    console.error(`Failed checks: ${failed.map((f) => f.name).join(', ')}`)
    process.exit(1)
  }
}

main().catch((error) => {
  console.error('[qa-live] fatal:', error instanceof Error ? error.message : error)
  process.exit(1)
})
