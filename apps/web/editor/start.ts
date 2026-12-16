import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './main'
import { validate } from './model'

const root = createRoot(document.getElementById('root')!)
async function load() {
    try {
        const res = await fetch('/__events')
        const data = await res.json()
        if (!res.ok) throw Error(data.error)
        validate(data.edits)
        root.render(createElement(App, { file: data }))
    } catch (err) {
        root.render(createElement('div', { className: 'error' }, '无法读取本地事件 · ' + (err as Error).message))
    }
}
void load()
