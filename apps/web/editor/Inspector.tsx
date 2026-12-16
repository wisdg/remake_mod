import { useContext, useState } from 'react'
import { achievements } from '@remake/data'
import { actualAge, propsEffect } from '@remake/core'
import type { TracedScene as Scene } from '../src/mod/trace'
import { audit } from './audit'
import { NumberField, Tokens, Workspace } from './Conditions'
import { label, names, type Catalog } from './model'
import { sample, type Prediction } from './scenes'

type Index = ReturnType<typeof audit>
const pct = (p: number) => p < 1e-9 ? '0%' : p > 0.999999999 ? '100%' : (p * 100).toFixed(2) + '%'

export function Cases({ live, scene, change, preset, set }: {
    live?: Scene; scene: Scene; change: (s: Scene) => void; preset: string; set: (v: string) => void
}) {
    const { state } = scene
    const stats = state.props.current
    const [error, warn] = useState('')
    const setState = (patch: Partial<typeof state>) => {
        set('custom')
        change({ ...scene, detached: '手动修改了试算处境，仅检查当前快照', state: { ...state, ...patch } })
    }
    const labels = { age: '试算岁', charm: '颜值', intelligence: '智力', strength: '体质', money: '家境', spirit: '快乐' }
    const elapsed = actualAge(state)
    return <div className="cases">
        <div className="line"><h2>试算处境</h2>
            <select aria-label="试算处境" value={preset} onChange={e => {
                const v = e.target.value
                try {
                    change(v === 'live' ? live! : sample(v as Parameters<typeof sample>[0]))
                    set(v)
                    warn('')
                } catch (err) { warn((err as Error).message) }
            }}>
                {live && <option value="live">当前游戏快照</option>}
                <option value="divorced">24 岁 · 离婚后</option>
                <option value="married">24 岁 · 婚姻中</option>
                <option value="wand">12 岁 · 魔法棒</option>
                <option value="return">62 岁 · 重返 12 岁</option>
                <option value="school">14 岁 · 中考前</option>
                <option value="exam">15 岁 · 再次中考</option>
                <option value="blank">从出生开始</option>
                <option disabled value="custom">自定义</option>
            </select>
        </div>
        {error && <p className="amber">{error}</p>}
        {state.life <= 0 && <p>人生结束 · 实际 {elapsed} 岁 · 修正 {stats.age} 岁</p>}
        {state.life > 0 && elapsed !== stats.age && <p>下一年 · 实际 {elapsed + 1} 岁 · 按 {stats.age + 1} 岁抽取</p>}
        {state.life > 0 && <div className="stats">
            {(Object.keys(labels) as (keyof typeof stats)[]).map(k => {
                const value = stats[k] + (k === 'age' ? 1 : 0)
                return <label key={k}>{k === 'age' ? '年龄池' : labels[k]}<NumberField name={labels[k]} value={value}
                    min={k === 'age' ? 0 : undefined} max={k === 'age' ? 500 : undefined}
                    change={v => setState({ props: propsEffect(state.props, { [k]: v - value }) })} /></label>
            })}
        </div>}
        <details><summary>本局经历 {state.events.size} · 持有天赋 {state.talents.size}</summary>
            <p>只改变试算副本，保留已有最高值、最低值和天赋触发次数。手动组合可能无法自然到达。</p>
            <h3>经历</h3><Tokens kind="EVT" ids={[...state.events]} change={ids => setState({ events: new Set(ids) })} limit={12} />
            <h3>天赋</h3><Tokens kind="TLT" ids={[...state.talents]} change={ids => setState({ talents: new Set(ids) })} />
        </details>
    </div>
}

function Results({ result, catalog, title }: { result: Prediction; catalog: Catalog; title: string }) {
    const { go } = useContext(Workspace)
    return <div className="result">
        <span>{title}</span>
        <strong>{pct(result.main + result.viaBranch)}</strong>
        <div className="meter"><div style={{ width: (result.main + result.viaBranch) * 100 + '%' }} /></div>
        <small>主抽 {pct(result.main)} · 分支 {pct(result.viaBranch)}</small>
        {result.reasons.map(s => <div key={s}>{s}</div>)}
        {!!result.empty && <div className="amber">没有可选事件 {pct(result.empty)}</div>}
        {result.outcomes.map((o, i) => <div key={i} className="outcome">
            {result.outcomes.length > 1 && <small>{pct(o.p)}</small>}
            {o.chain.length > 1 && <div>{o.chain.map((n, j) => <button className="link" key={j}
                title={label('EVT', n, catalog)} onClick={() => go(n)}>{j > 0 ? '→ ' : ''}#{n}</button>)}</div>}
            {Object.entries(o.changes).map(([k, v]) => <b key={k}>{names[k]} {v > 0 && '+'}{v}　</b>)}
            {!!o.achievements.length && <div>成就 · {o.achievements.map(n => achievements.get(n)?.name).join('、')}</div>}
        </div>)}
    </div>
}

export function Compare({ id, before, after, base }: { id: number; before: Prediction; after: Prediction; base: Catalog }) {
    const { catalog, go } = useContext(Workspace)
    const changes = [...new Set([...before.probabilities.keys(), ...after.probabilities.keys()])]
        .map(n => ({ n, p: before.probabilities.get(n) ?? 0, q: after.probabilities.get(n) ?? 0 }))
        .filter(({ n, p, q }) => n !== id && Math.abs(p - q) > 1e-10)
        .sort((a, b) => Math.abs(b.p - b.q) - Math.abs(a.p - a.q))
    return <>
        <div className="line"><h3>{after.age} 岁 · 发生概率</h3><small>{after.exact ? '自然抽取' : '抽样估计'} · 忽略指定</small></div>
        <div className="compare">
            <Results result={before} catalog={base} title="已保存" />
            <Results result={after} catalog={catalog} title="当前草稿" />
        </div>
        <p>命中后显示整条事件链的属性净变化与当年新成就。</p>
        <h3>其他主事件的概率变化 · {changes.length}</h3>
        {!changes.length && <p>在这份处境下，其他主事件的概率保持不变。</p>}
        {changes.map(({ n, p, q }) => <button key={n} className="item line" disabled={!catalog.events.has(n)} onClick={() => go(n)}>
            <span className="cut">{(catalog.events.get(n) ?? base.events.get(n))?.event}</span>
            <small className={p > q ? 'amber' : 'yes'}>{pct(p)} → {pct(q)}</small>
        </button>)}
    </>
}

export function Links({ index, id, prediction }: { index: Index; id: number; prediction?: Prediction }) {
    const { catalog, go } = useContext(Workspace)
    const list = index.incoming.get(id) ?? []
    const to = catalog.events.get(id)?.branch ?? []
    const refs = [...(index.reads.get(id) ?? [])]
    const rivals = [...(prediction?.competitors ?? [])].sort((a, b) =>
        prediction!.probabilities.get(b)! - prediction!.probabilities.get(a)!)
    return <>
        <h3>条件读取 · {refs.length}</h3>
        <p>年龄下限只考虑正向前置和年龄顺序，实际机会还受其他条件与竞争影响。</p>
        {refs.map(([n, kinds]) => {
            const first = index.earliest.get(n)
            return <button className="item" key={n} onClick={() => go(n)} disabled={n === id}>
                <code>{[...kinds].join('、')}　#{n}</code>
                <div>{label('EVT', n, catalog)}</div>
                <small>{first !== undefined ? '最早 ' + first + ' 岁' : '按年龄递增未找到入口'}</small>
            </button>
        })}
        {!!prediction && <details>
            <summary>{prediction.age} 岁同层竞争 · {rivals.length}</summary>
            <p>只列与本事件同时有资格参与主抽的其他事件。右侧为各自的年度主抽概率。</p>
            {rivals.map(n => <button className="item line" key={n} onClick={() => go(n)}>
                <span className="cut">#{n} {label('EVT', n, catalog)}</span>
                <small>{pct(prediction.probabilities.get(n)!)}</small>
            </button>)}
        </details>}
        <h3>从这里触发 · {to.length}</h3>
        {to.map((b, i) => <button key={i} className="item" onClick={() => go(b.event)}>
            <code>分支 {i + 1}　#{b.event}</code><div>{label('EVT', b.event, catalog)}</div></button>)}
        <h3>引用这里 · {list.length}</h3>
        <p>分支入口会直接触发本事件。条件引用表示对方会读取这条经历。</p>
        {list.map(r => <button className="item" key={r.kind + r.id} onClick={() => go(r.id)} disabled={!r.link}>
            <code>{r.kind}　#{r.id}</code><div>{r.link ? label('EVT', r.id, catalog) : r.title}</div></button>)}
    </>
}

export function Peers({ index, id, exclude }: { index: Index; id: number; exclude: (ids: number[], target: number) => void }) {
    const { catalog, go } = useContext(Workspace)
    const { ids, common, excludes } = index.related(id)
    const [choice, select] = useState<number>()
    const target = common.find(([n]) => n === choice)?.[0] ?? common[0]?.[0]
    const [checked, set] = useState<number[]>([])
    const selected = checked.filter(n => ids.includes(n) && target && !excludes.get(n)?.has(target))
    return <>
        <h3>共用前置经历 · {ids.length}</h3>
        <p>准入条件里至少有一组相同的经历列表。对照哪些事件在排除条件中也提到了同一段经历。</p>
        {!!target && <>
            <select aria-label="比较排除条件" value={target} onChange={e => { select(Number(e.target.value)); set([]) }}>
                {common.map(([n, count]) => <option key={n} value={n}>{count}/{ids.length} 提到 #{n} {label('EVT', n, catalog)}</option>)}
            </select>
            <p>只统计正向引用，组合条件还需逐条复核。勾选后将这段经历作为独立的排除理由，保留旧规则。</p>
            <button className="primary" disabled={!selected.length} onClick={() => { exclude(selected, target); set([]) }}>
                为选中项添加排除 · {selected.length}
            </button>
        </>}
        {!target && <p>没有找到被多条规则共同引用、同时又有差异的排除项。</p>}
        {ids.map(n => {
            const has = target && excludes.get(n)?.has(target)
            return <div className={'peer row' + (n === id ? ' active' : '')} key={n}>
                {target && <input type="checkbox" aria-label={'选择 #' + n} disabled={!!has} checked={selected.includes(n)}
                    onChange={() => set(selected.includes(n) ? selected.filter(x => x !== n) : [...selected, n])} />}
                <button className="link" onClick={() => go(n)}><code>#{n}</code> {label('EVT', n, catalog)}</button>
                {has && <small>已提到</small>}
            </div>
        })}
    </>
}
