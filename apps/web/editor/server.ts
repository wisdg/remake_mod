/// <reference types="bun" />
import type { Plugin } from 'vite'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const file = fileURLToPath(new URL('../../../packages/data/event-edits.json', import.meta.url))
const version = (data: string) => createHash('sha256').update(data).digest('hex')

export function eventEditor(): Plugin {
    return {
        name: 'remake-local-events',
        apply: 'serve',
        handleHotUpdate(ctx) {
            if (ctx.file !== file) return
            // 保存后刷新游戏才载入新数据，避免打断正在进行的人生或另一页的编辑。
            for (const mod of ctx.modules) ctx.server.moduleGraph.invalidateModule(mod)
            return []
        },
        configureServer(server) {
            server.middlewares.use('/__events', async (req, res) => {
                function reply(status: number, body: unknown) {
                    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
                    res.end(JSON.stringify(body))
                }
                const host = req.headers.host ?? ''
                if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host) ||
                    !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? ''))
                    return reply(403, { error: '请在本机通过 localhost 打开事件编辑器' })
                try {
                    if (req.method === 'GET') {
                        const raw = readFileSync(file, 'utf8')
                        return reply(200, { edits: JSON.parse(raw), version: version(raw) })
                    }
                    if (req.method !== 'PUT' || !['http://' + host, 'https://' + host].includes(req.headers.origin ?? '') ||
                        req.headers['content-type'] !== 'application/json') return reply(403, { error: '仅允许本机同源保存' })
                    let raw = ''
                    req.setEncoding('utf8')
                    for await (const chunk of req) {
                        raw += chunk
                        if (raw.length > 2_000_000) return reply(413, { error: '单次修改过大' })
                    }
                    const edits = JSON.parse(raw)
                    const { validate } = await server.ssrLoadModule('/editor/model.ts')
                    validate(edits)
                    if (version(readFileSync(file, 'utf8')) !== req.headers['if-match'])
                        return reply(409, { error: '文件已被其他窗口修改，未覆盖。请复制要保留的改动，再刷新页面。' })
                    const next = JSON.stringify(edits, null, 2) + '\n'
                    const tmp = file + '.' + randomUUID() + '.tmp'
                    writeFileSync(tmp, next, { flag: 'wx' })
                    renameSync(tmp, file)
                    reply(200, { version: version(next) })
                } catch (err) {
                    reply(400, { error: (err as Error).message })
                }
            })
        },
    }
}
