// SRS-ERP front door on the production server (Windows, no Apache/IIS).
//
// PHP's built-in server answers one request at a time, so every user waited
// behind every other user's request. This gateway listens on the public port
// and:
//   * serves the built frontend (public/) itself, gzip-compressed, with long
//     caching for the hashed /assets files, so browsers stop re-downloading
//     them and PHP never sees them;
//   * gzips the JSON answers of the API on the way back;
//   * hands every other request to the least busy of several local
//     `php -S` workers.
// Only Node's own modules are used, so nothing has to be installed.
//
// Usage: node srs-gateway.js <publicDir> <listenHost:port> <workerPort>...
'use strict'

const http = require('http')
const fs = require('fs')
const path = require('path')
const zlib = require('zlib')

const [publicArg, listenArg, ...workerArgs] = process.argv.slice(2)
if (!publicArg || !listenArg || workerArgs.length === 0) {
  console.error('Usage: node srs-gateway.js <publicDir> <host:port> <workerPort>...')
  process.exit(2)
}
const PUBLIC = path.resolve(publicArg)
const [LISTEN_HOST, LISTEN_PORT] = listenArg.includes(':') ? listenArg.split(':') : ['0.0.0.0', listenArg]
const workers = workerArgs.map(port => ({ port: Number(port), busy: 0, downUntil: 0 }))

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.map': 'application/json',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.pdf': 'application/pdf',
}
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.xml', '.map', '.ico'])
const gzipCache = new Map() // file -> { tag, body }
// php -S closes every connection, so do not try to keep any open.
const agent = new http.Agent({ keepAlive: false })

function log(...parts) {
  console.log(new Date().toISOString(), ...parts)
}

// A file under public/ that the gateway may serve itself (never PHP files,
// dotfiles or anything outside public/).
function staticFile(urlPath) {
  let decoded
  try { decoded = decodeURIComponent(urlPath) } catch { return null }
  if (decoded.includes('\0')) return null
  const file = path.join(PUBLIC, path.normalize(decoded))
  if (!file.startsWith(PUBLIC + path.sep)) return null
  const rel = path.relative(PUBLIC, file)
  if (rel.split(path.sep).some(part => part.startsWith('.')) || path.extname(file).toLowerCase() === '.php') return null
  try {
    const stat = fs.statSync(file)
    return stat.isFile() ? { file, stat } : null
  } catch { return null }
}

function sendFile(req, res, { file, stat }, cacheControl) {
  const ext = path.extname(file).toLowerCase()
  const tag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`
  const headers = {
    'Content-Type': TYPES[ext] || 'application/octet-stream',
    'Cache-Control': cacheControl,
    'Last-Modified': stat.mtime.toUTCString(),
    ETag: tag,
    'X-Content-Type-Options': 'nosniff',
  }
  if (req.headers['if-none-match'] === tag) {
    res.writeHead(304, headers)
    return res.end()
  }
  const gzip = COMPRESSIBLE.has(ext) && stat.size > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')
  if (gzip) {
    let cached = gzipCache.get(file)
    if (!cached || cached.tag !== tag) {
      cached = { tag, body: zlib.gzipSync(fs.readFileSync(file), { level: 6 }) }
      gzipCache.set(file, cached)
    }
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', 'Content-Length': cached.body.length })
    return res.end(req.method === 'HEAD' ? undefined : cached.body)
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size })
  if (req.method === 'HEAD') return res.end()
  fs.createReadStream(file).on('error', () => res.destroy()).pipe(res)
}

function pickWorker() {
  const now = Date.now()
  const alive = workers.filter(w => w.downUntil <= now)
  const pool = alive.length ? alive : workers
  return pool.reduce((best, w) => (w.busy < best.busy ? w : best), pool[0])
}

function proxy(req, res, attempt = 0) {
  const worker = pickWorker()
  worker.busy++
  let done = false
  const finish = () => { if (!done) { done = true; worker.busy-- } }

  const headers = { ...req.headers }
  // Replace, never append: a client cannot fake its address through us.
  headers['x-forwarded-for'] = req.socket.remoteAddress || ''
  headers['x-forwarded-proto'] = 'http'
  headers['x-forwarded-host'] = req.headers.host || ''
  headers['x-forwarded-port'] = String(LISTEN_PORT)

  const upstream = http.request({
    host: '127.0.0.1', port: worker.port, method: req.method, path: req.url, headers, agent,
  }, upRes => {
    const headers = upRes.headers
    const status = upRes.statusCode || 502
    const gzip = req.method !== 'HEAD' && status !== 204 && status !== 304
      && /^application\/json\b/.test(headers['content-type'] || '') && !headers['content-encoding']
      && !(Number(headers['content-length']) <= 1024)
      && /\bgzip\b/.test(req.headers['accept-encoding'] || '')
    if (gzip) {
      delete headers['content-length']
      delete headers.etag
      headers['content-encoding'] = 'gzip'
      headers.vary = headers.vary ? `${headers.vary}, Accept-Encoding` : 'Accept-Encoding'
      res.writeHead(status, headers)
      // Level 1: nearly as small as the default for JSON and much cheaper.
      const packer = zlib.createGzip({ level: 1 })
      packer.on('error', () => res.destroy())
      upRes.pipe(packer).pipe(res)
    } else {
      res.writeHead(status, headers)
      upRes.pipe(res)
    }
    upRes.on('end', finish)
    upRes.on('error', () => { finish(); res.destroy() })
  })
  upstream.setTimeout(330_000, () => upstream.destroy(new Error('worker timeout')))
  upstream.on('error', err => {
    finish()
    // The worker refused the connection before reading anything: try another.
    if (err.code === 'ECONNREFUSED' && !res.headersSent) {
      worker.downUntil = Date.now() + 5000
      if (attempt < workers.length - 1) {
        return proxy(req, res, attempt + 1)
      }
    }
    log('proxy error', worker.port, req.method, req.url, err.message)
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('SRS-ERP is restarting. Please try again in a few seconds.')
    } else {
      res.destroy()
    }
  })
  res.on('close', finish)
  // Start sending the body only once connected, so a refused request can
  // still be retried on another worker with nothing lost.
  upstream.on('socket', socket => {
    if (socket.connecting) socket.once('connect', () => req.pipe(upstream))
    else req.pipe(upstream)
  })
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0]
  const isRead = req.method === 'GET' || req.method === 'HEAD'
  const isBackend = /^\/(api|sanctum|broadcasting)(\/|$)/.test(urlPath)

  if (isRead && !isBackend) {
    const found = urlPath !== '/' && staticFile(urlPath)
    if (found) {
      const hashed = urlPath.startsWith('/assets/')
      return sendFile(req, res, found, hashed ? 'public, max-age=31536000, immutable' : 'no-cache')
    }
    // Any other page is the single-page app (same as routes/web.php).
    const index = staticFile('/index.html')
    if (index && /text\/html|\*\/\*/.test(req.headers.accept || '*/*')) {
      return sendFile(req, res, index, 'no-cache')
    }
  }
  return proxy(req, res)
})

server.keepAliveTimeout = 65_000
server.headersTimeout = 70_000
server.on('clientError', (err, socket) => socket.destroy())
server.listen(Number(LISTEN_PORT), LISTEN_HOST, () => {
  log(`SRS gateway on ${LISTEN_HOST}:${LISTEN_PORT} -> PHP workers ${workers.map(w => w.port).join(', ')} (public: ${PUBLIC})`)
})
