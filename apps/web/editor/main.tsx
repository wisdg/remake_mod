import { useEffect, useMemo, useRef, useState } from 'react'
import { inspectYear } from '@remake/core'
import ThemeToggle from '../src/components/ThemeToggle'
import type { TracedScene } from '../src/mod/trace'
import { EventForm } from './EventForm'
import { Workspace } from './Conditions'
import { Cases, Compare, Links, Peers } from './Inspector'
import { addExclusion, audit } from './audit'
import { applyEdits, ruleKey, same, update, validate, type Catalog, type Edits, type Fields } from './model'
import { fromGame, sample } from './scenes'
import { readExamples, saveExamples, verify } from './checks'
import { Examples, PathCheck } from './Examples'
import { replay } from './replay'
import { examTrial } from './exam'
import { Timeline } from './Timeline'
import '../src/styles/colors.css'
import '../src/styles/common.css'
import './style.css'

export interface FileState { edits: Edits; version: string }
const tabs = ['试算', '引用', '同类']
const filters = ['全部', '待检查', '已修改']
const fieldNames: Record<keyof Fields, string> = {
    event: '正文', postEvent: '追加文案', include: '准入', exclude: '排除', effect: '效果',
    branch: '分支', grade: '稀有度', NoRandom: '随机开关', format: '年份替换',
}

function Library({ catalog, index, edits, id, go, create, age, chances }: {
    catalog: Catalog; index: ReturnType<typeof audit>; edits: Edits; id: number; go: (n: number) => void; create: () => void
    age: number; chances?: Map<number, number>
}) {
    const [q, search] = useState('')
    const [filter, show] = useState(0)
    const [kind, check] = useState('')
    const [scope, restrict] = useState('')
    const [limit, more] = useState(80)
    const query = q.trim().replace(/^#/, '')
    const entries = [...catalog.events.values()].filter(e => {
        if (scope === 'pool' && !index.agesOf.get(e.id)?.has(age)) return false
        if (scope === 'eligible' && !chances?.has(e.id)) return false
        if (filter === 1 && !index.issues.get(e.id)?.some(i => !kind || kind === i.kind)) return false
        if (filter === 2 && !edits[e.id]) return false
        return !query || String(e.id).includes(query) || e.event.includes(query) || e.postEvent?.includes(query)
    })
    const counts = [catalog.events.size, index.issues.size, Object.keys(edits).length]
    if (scope === 'eligible') entries.sort((a, b) => chances!.get(b.id)! - chances!.get(a.id)!)
    const visible = entries.slice(0, limit)
    const selected = entries.find(e => e.id === id)
    if (selected && !visible.includes(selected)) visible.unshift(selected)
    return <nav>
        <div className="tools">
            <div className="line"><h2>事件库</h2><button className="link" onClick={create}>＋ 新建</button></div>
            <input type="search" value={q} placeholder="搜索编号、剧情或追加文案" onChange={e => { search(e.target.value); more(80) }} />
            <div className="tabs">{filters.map((name, i) => <button key={i} aria-pressed={filter === i}
                onClick={() => { show(i); more(80) }}>{name} <small>{counts[i]}</small></button>)}</div>
            <select aria-label="事件范围" value={scope} onChange={e => restrict(e.target.value)}>
                <option value="">所有年龄与入口</option>
                <option value="pool">{age} 岁池中的所有事件</option>
                <option value="eligible">试算中可抽中的主事件 · {chances?.size ?? '暂停'}</option>
            </select>
            {filter === 1 && <select aria-label="检查类别" value={kind} onChange={e => check(e.target.value)}>
                <option value="">全部提示 · 需要人工判断</option>
                {['入口', '时序', '权重', '差异', '分支', '条件'].map(k => <option key={k}>{k}</option>)}
            </select>}
        </div>
        <div className="library" key={q + filter + kind + scope}>
            {visible.map(e => <button className={'item' + (id === e.id ? ' active' : '')} key={e.id} onClick={() => go(e.id)}>
                <div className="row"><code>#{e.id}</code>
                    {scope === 'eligible' && <small>{(chances!.get(e.id)! * 100).toFixed(2)}%</small>}
                    {index.issues.has(e.id) && <small className="amber">△ {index.issues.get(e.id)![0]!.kind}</small>}
                    {edits[e.id] && <small className="yes push">已修改</small>}
                </div>
                <div className="snippet">{e.event || '待填写正文'}</div>
            </button>)}
            {!entries.length && <p>此范围内没有匹配的事件</p>}
            {limit < entries.length && <button className="item" onClick={() => more(limit + 100)}>继续显示 · 剩余 {entries.length - limit}</button>}
        </div>
    </nav>
}

const live = fromGame()
const demo = new URLSearchParams(location.search).get('canvas') === 'exam'
export function App({ file }: { file: FileState }) {
    const [saved, sync] = useState(file)
    const [history, record] = useState({ list: [file.edits], at: 0 })
    const edits = history.list[history.at]!
    const [selection, select] = useState(Number(location.hash.slice(1)) || (demo ? 10943 : 10268))
    const [examples, changeExamples] = useState(readExamples)
    const [timeline, showTimeline] = useState(demo)
    const [preset, setPreset] = useState(demo ? 'exam' : live ? 'live' : 'divorced')
    const [scene, replaceScene] = useState<TracedScene>(() => {
        if (!demo && live) return live
        try { return sample(demo ? 'exam' : 'divorced') } catch { return sample('blank') }
    })
    const [past, keep] = useState<{ scene: TracedScene; preset: string }[]>([])
    function step(next: TracedScene) {
        keep([...past, { scene, preset }])
        replaceScene(next)
        setPreset('custom')
        showTimeline(true)
    }
    function setScene(s: TracedScene) {
        replaceScene(s)
        keep([])
    }
    const [tab, open] = useState(0)
    const [notice, notify] = useState('')
    const [busy, wait] = useState(false)
    const modal = useRef<HTMLDialogElement>(null)
    const article = useRef<HTMLElement>(null)
    const base = useMemo(() => applyEdits(saved.edits), [saved])
    const baseline = useMemo(() => audit(base), [base])
    const { catalog, error } = useMemo(() => {
        try { return { catalog: validate(edits), error: '' } }
        catch (err) { return { catalog: applyEdits(edits), error: (err as Error).message } }
    }, [edits])
    const key = ruleKey(edits)
    const rules = useMemo(() => applyEdits(JSON.parse(key)), [key])
    const index = useMemo(() => audit(rules), [rules])
    const baseRoute = useMemo(() => replay(scene, base), [scene, base])
    const route = useMemo(() => !error && (base === rules ? baseRoute : replay(scene, rules)), [error, scene, rules, base, baseRoute])
    const trial = preset === 'exam' && selection === 10943 && !error ? examTrial(edits) : undefined
    const reports = useMemo(() => error ? [] : examples.map(o => verify(o, rules)), [error, examples, rules])
    const id = catalog.events.has(selection) ? selection : 10268
    const e = catalog.events.get(id)!
    const dirty = [...new Set([...Object.keys(saved.edits), ...Object.keys(edits)])]
        .filter(k => !same(saved.edits[k], edits[k])).map(Number)
    const indirect = [...index.issues].flatMap(([n, notes]) => dirty.includes(n) ? [] :
        notes.filter(t => !baseline.issues.get(n)?.some(prev => prev.note === t.note)).map(t => ({ n, ...t })))
    const inspect = useMemo(() => scene.state.life > 0 ? inspectYear(scene) : null, [scene])
    const view = useMemo(() => {
        if (error) return { error }
        if (!inspect) return { error: '这段人生已结束' }
        try { return { before: inspect(id, base), after: inspect(id, rules) } }
        catch (err) { return { error: (err as Error).message } }
    }, [base, rules, id, error, inspect])
    useEffect(() => {
        const selectHash = () => select(Number(location.hash.slice(1)))
        window.addEventListener('hashchange', selectHash)
        return () => window.removeEventListener('hashchange', selectHash)
    }, [])
    useEffect(() => { article.current?.scrollTo(0, 0) }, [id])
    useEffect(() => {
        if (!dirty.length) return
        const alert = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true }
        window.addEventListener('beforeunload', alert)
        return () => window.removeEventListener('beforeunload', alert)
    }, [dirty.length])
    function go(n: number) {
        if (catalog.events.has(n)) {
            select(n)
            location.hash = String(n)
        }
    }
    function edit(next: Edits) {
        if (same(next, edits)) return
        notify('')
        const list = history.list.slice(Math.max(0, history.at - 99), history.at + 1)
        record({ at: list.length, list: [...list, next] })
    }
    function create() {
        const n = Math.max(...catalog.events.keys()) + 1
        edit(update(edits, n, { fields: { event: '', grade: 0 } }))
        select(n)
        location.hash = String(n)
    }
    function reset() {
        const next = { ...edits }
        delete next[id]
        edit(next)
    }
    async function save() {
        wait(true)
        try {
            const res = await fetch('/__events', { method: 'PUT',
                headers: { 'Content-Type': 'application/json', 'If-Match': saved.version }, body: JSON.stringify(edits) })
            const data = await res.json()
            if (!res.ok) throw Error(data.error)
            sync({ edits, version: data.version })
            modal.current?.close()
            notify('已保存到本地。刷新游戏后生效。')
        } catch (err) { notify((err as Error).message) }
        finally { wait(false) }
    }
    return <Workspace.Provider value={{ catalog, go, matches: view.after?.matches ?? new Map(), membership: view.after?.membership ?? {} }}>
        <header>
            <div className="brand">◈ 事件工坊</div>
            <button className="timeline-toggle" aria-expanded={timeline} onClick={() => showTimeline(!timeline)}>
                {timeline ? '收起年龄图' : '展开年龄图'}
            </button>
            <span role="status" className="push">{notice || (dirty.length ? dirty.length + ' 条未保存' : '已同步')}</span>
            <button disabled={!history.at} onClick={() => record({ ...history, at: history.at - 1 })}>↶ 撤销</button>
            <button disabled={history.at === history.list.length - 1} onClick={() => record({ ...history, at: history.at + 1 })}>↷ 重做</button>
            <button className="primary" disabled={!dirty.length || !!error} onClick={() => { notify(''); modal.current!.showModal() }}>检查并保存</button>
            <ThemeToggle />
        </header>
        {timeline && <Timeline {...{ scene, id }} prediction={view.after}
            step={step}
            back={!past.length ? undefined : () => {
                const prev = past.at(-1)!
                replaceScene(prev.scene)
                setPreset(prev.preset)
                keep(past.slice(0, -1))
            }}
            demo={() => {
                try { setScene(sample('exam')); setPreset('exam'); go(10943); open(0) }
                catch (err) { notify((err as Error).message) }
            }} />}
        {error && <div className="error" role="alert">{error}　<button onClick={() => go(Number(error.match(/#(\d+)/)?.[1]))}>查看</button></div>}
        <main>
            <Library {...{ catalog, index, edits, id, go, create }} age={scene.state.props.current.age + 1} chances={view.after?.probabilities} />
            <article ref={article}>
                {trial && <details className="trial">
                    <summary>中考实验 · 试着让参军意愿在 14 岁出现</summary>
                    <p>给 #10258 增加 14 岁第 3 层入口，沿用 15 岁权重。新增入口要求读过普通初中，且没有进入体校、取得中考结果或正式入伍的经历。保留原有 15、16 岁规则。</p>
                    <button onClick={() => {
                        edit(trial)
                        setScene(sample('school'))
                        setPreset('school')
                        go(10258)
                        open(0)
                        showTimeline(true)
                    }}>载入草稿并试算 14 岁</button>
                </details>}
                <EventForm key={id} {...{ e, index, reset }} edit={v => edit(update(edits, id, v))}
                    modified={!!edits[id]} age={scene.state.props.current.age + 1} related={() => open(2)} />
            </article>
            <aside>
                <div className="tabs">{tabs.map((t, i) => <button key={i} aria-pressed={tab === i} onClick={() => open(i)}>{t}</button>)}</div>
                <div hidden={tab !== 0}>
                    <Cases {...{ live, scene, preset }} change={setScene} set={v => {
                        setPreset(v)
                        if (v === 'return' || v === 'exam' || v === 'school') showTimeline(true)
                        if (v === 'school') go(10258)
                        if (v === 'exam') go(10943)
                    }} />
                    {route && <PathCheck result={route} saved={baseRoute} years={scene.trace?.length ?? 0}
                        locate={d => { step(d.before); go(d.step.events[0]!) }} inspect={step} />}
                    <Examples {...{ id, scene, reports }} list={examples}
                        update={list => {
                            try { saveExamples(list); changeExamples(list) }
                            catch { notify('浏览器无法保存用例，请检查本地存储空间') }
                        }}
                        load={o => { go(o.id); setScene(o.scene); setPreset('custom') }} />
                    {view.before && view.after ? <Compare {...{ id, base }} before={view.before} after={view.after} />
                        : <p className="amber">试算暂停 · {view.error}</p>}
                </div>
                {tab === 1 && <Links {...{ id, index }} prediction={view.after} />}
                {tab === 2 && <Peers key={id} {...{ id, index }} exclude={(ids, target) => {
                    edit(ids.reduce((all, n) => update(all, n, { fields: { exclude: addExclusion(catalog.events.get(n)!.exclude, target) } }), edits))
                    open(0)
                }} />}
            </aside>
        </main>
        <dialog ref={modal} onCancel={ev => { if (busy) ev.preventDefault() }}>
            <h2>保存 {dirty.length} 条事件</h2>
            <p>已检查字段、引用和分支循环。下方的规则提示供人工复核。</p>
            {route && route.kind === 'blocked' && baseRoute.kind === 'complete' &&
                <p className="amber">当前试算路径将在 {route.stop.step.entry} 岁中断 · {route.stop.reason}</p>}
            {!!reports.length && <h3>回归用例 · {reports.filter(r => r.state === '通过').length} / {reports.length} 通过</h3>}
            {reports.map((r, i) => r.state !== '通过' && <p key={i} className="amber">{examples[i]!.name} · #{examples[i]!.id} · {r.state} · {r.text}</p>)}
            {!!indirect.length && <h3>其他事件新增的提示 · {indirect.length}</h3>}
            {indirect.map(({ n, note }) => <div key={n + note} className="review">
                <button className="link" disabled={busy} onClick={() => { go(n); modal.current!.close() }}>#{n} {catalog.events.get(n)?.event}</button>
                <p className="amber">{note}</p>
            </div>)}
            <h3>本次修改</h3>
            {dirty.map(n => {
                const old = base.events.get(n)
                const current = catalog.events.get(n)
                const diff = (Object.keys(fieldNames) as (keyof Fields)[]).filter(k => !same(old?.[k], current?.[k])).map(k => fieldNames[k])
                if (!same(edits[n]?.pool, saved.edits[n]?.pool)) diff.push('年龄池')
                return <div key={n} className="review">
                    <button className="link" disabled={!current || busy} onClick={() => { go(n); modal.current!.close() }}>#{n} {current?.event ?? old?.event}</button>
                    <p>{current ? (old ? diff.join('、') : '新增事件') : '删除本地事件'} · {index.incoming.get(n)?.length ?? 0} 处引用</p>
                    {index.issues.get(n)?.map(i => <div className="amber" key={i.note}>{i.note}</div>)}
                </div>
            })}
            {notice && <p className="amber">{notice}</p>}
            <div className="row"><button disabled={busy} onClick={() => modal.current!.close()}>继续编辑</button>
                <button className="primary push" disabled={busy} onClick={save}>确认保存</button></div>
        </dialog>
    </Workspace.Provider>
}
