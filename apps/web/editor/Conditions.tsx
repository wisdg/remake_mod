import { createContext, useContext, useRef, useState } from 'react'
import { parseAtom, type Expr } from '../src/mod/codex'
import { encode, expression, kinds, label, names, original, refs } from './model'

export const Workspace = createContext({
    catalog: original,
    go: (_id: number) => {},
    matches: new Map<string, number>(),
    membership: {} as Record<string, ReadonlySet<number>>,
})

export function NumberField({ value, name, change, min = -999999, max = 999999, decimal = false }: {
    value: number; name: string; change: (v: number) => void; min?: number; max?: number; decimal?: boolean
}) {
    return <input type="number" aria-label={name} min={min} max={max} step={decimal ? 'any' : 1}
        key={value} defaultValue={value} onFocus={e => e.target.select()}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onBlur={e => {
            const el = e.currentTarget
            if (el.value && el.validity.valid && el.valueAsNumber !== value) change(el.valueAsNumber)
            else {
                if (!el.value || !el.validity.valid) el.reportValidity()
                el.value = String(value)
            }
        }} />
}

export function Picker({ kind = 'EVT', choose, omit = [], text }: {
    kind?: string; choose: (id: number) => void; omit?: number[]; text: string
}) {
    const { catalog } = useContext(Workspace)
    const modal = useRef<HTMLDialogElement>(null)
    const [query, setQuery] = useState<string>()
    const items = query === undefined ? [] : [...refs(kind, catalog).keys()]
        .filter(n => !omit.includes(n) && (String(n).includes(query) || label(kind, n, catalog).includes(query)))
        .slice(0, 60)
    return <>
        <button className="link" onClick={() => { setQuery(''); modal.current!.showModal() }}>{text}</button>
        <dialog ref={modal} onClose={() => setQuery(undefined)}>
            <div className="line"><h2>选择{names[kind]}</h2><button onClick={() => modal.current!.close()}>关闭</button></div>
            <input autoFocus type="search" placeholder="搜索编号或内容" value={query ?? ''}
                onChange={e => setQuery(e.target.value.trim().replace(/^#/, ''))} />
            <div className="options">
                {items.map(n => <button key={n} onClick={() => { modal.current!.close(); choose(n) }}>
                    <code>#{n}</code> {label(kind, n, catalog)}</button>)}
                {!items.length && <p>没有匹配项</p>}
            </div>
        </dialog>
    </>
}

export function Tokens({ kind, ids, change, limit = 4, showHits }: {
    kind: string; ids: number[]; change: (ids: number[]) => void; limit?: number; showHits?: boolean
}) {
    const { catalog, go, membership } = useContext(Workspace)
    const [more, expand] = useState(false)
    const canJump = kind === 'EVT' || kind === 'AEVT'
    const items = ids.map((n, i) => ({ n, i, hit: showHits && membership[kind]?.has(n) }))
    if (showHits) items.sort((a, b) => Number(!!b.hit) - Number(!!a.hit))
    return <div className="tokens">
        {(more ? items : items.slice(0, limit)).map(({ n, i, hit }) => {
            const title = label(kind, n, catalog)
            return <span key={i} className={ids.indexOf(n) < i ? 'repeat' : hit ? 'hit' : ''}>
                <button disabled={!canJump || !catalog.events.has(n)} title={'#' + n + ' ' + title} onClick={() => go(n)}>{hit && '✓ '}{title}</button>
                <button aria-label={'移除 #' + n} onClick={() => change(ids.filter((_, j) => i !== j))}>×</button>
            </span>
        })}
        {ids.length > limit && <button className="link" onClick={() => expand(!more)}>{more ? '收起' : '另 ' + (ids.length - limit) + ' 项'}</button>}
        <Picker kind={kind} choose={n => change([...ids, n])} omit={ids} text="＋ 添加" />
    </div>
}

const ops: Record<string, string> = { '=': '等于', '!=': '不等于', '>': '大于', '>=': '至少', '<': '小于', '<=': '至多', '?': '符合任一', '!': '全不符合' }
type Change = (e: Expr | null) => void

function Leaf({ node, change, test }: { node: string; change: Change; test: boolean }) {
    const { key, op, value } = parseAtom(node)!
    const { matches } = useContext(Workspace)
    const match = test ? matches.get(node) : undefined
    const set = kinds.includes(key)
    const [switchTo, request] = useState('')
    const list = [value].flat()
    const operator = set ? (op === '!' || op === '!=' ? '!' : '?') : op
    function replace(ids: number[], sign = operator, field = key) {
        change(ids.length ? field + sign + JSON.stringify(ids) : null)
    }
    return <div className="leaf">
        <div className="row">
            <select value={key} aria-label="判断对象" onChange={e => {
                const k = e.target.value
                if (kinds.includes(k)) request(k)
                else { request(''); change(k + (set ? '>0' : node.slice(key.length))) }
            }}>
                {Object.entries(names).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
            </select>
            <select value={operator} aria-label="判断方式" onChange={e => {
                const sign = e.target.value
                if (['?', '!'].includes(sign)) replace(list, sign)
                else change(key + sign + list[0])
            }}>
                {Object.keys(ops).filter(o => !set || ['?', '!'].includes(o)).map(o => <option key={o} value={o}>{ops[o]}</option>)}
            </select>
            {!set && typeof value === 'number' && <NumberField name={names[key]!} value={value} decimal
                change={v => change(key + op + v.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }))} />}
            {match !== undefined && <small className={match > 0 ? 'yes' : 'muted'} title="按右侧试算处境，在天赋结算后判断">
                {match < 0.000001 ? '未满足' : match > 0.999999 ? '满足' : Math.round(match * 100) + '% 满足'}
            </small>}
            <button aria-label="移除条件" className="link push" onClick={() => change(null)}>×</button>
        </div>
        {switchTo && <div className="row"><Picker kind={switchTo} text={'选择' + names[switchTo] + '以替换'} choose={id => {
            request(''); replace([id], '?', switchTo)
        }} /><button className="link" onClick={() => request('')}>取消</button></div>}
        {set && <Tokens kind={key} ids={list} showHits={test} change={ids => replace(ids)} />}
        {!set && Array.isArray(value) && <div className="row">{value.map((v, i) => <span key={i}>
            <NumberField name="可选值" value={v} change={n => replace(value.map((x, j) => i === j ? n : x))} />
            <button className="link" onClick={() => replace(value.filter((_, j) => i !== j))}>×</button>
        </span>)}<button className="link" onClick={() => replace([...value, 0])}>＋ 数值</button></div>}
        {new Set(list).size < list.length && <button className="link amber" onClick={() => replace([...new Set(list)])}>移除重复项</button>}
    </div>
}

function Group({ node, test, change, join = '&' }: { node?: Expr; test: boolean; change: Change; join?: '&' | '|' }) {
    const { items, op } = !node || typeof node === 'string'
        ? { items: node ? [node] : [], op: join } : node
    function append(next: Expr, sign = op) {
        change({ op: sign, items: [...items, next] })
    }
    return <div className="group">
        {items.length > 1 && <select aria-label="组合方式" value={op} onChange={e => change({ op: e.target.value as '&' | '|', items })}>
            <option value="&">全部满足</option><option value="|">任一满足</option>
        </select>}
        {items.map((child, i) => {
            const edit = (v: Expr | null) => {
                const next = items.flatMap((item, j) => i !== j ? [item] : v ? [v] : [])
                change(next.length ? { op, items: next } : null)
            }
            return typeof child === 'string' ? <Leaf node={child} key={i} test={test} change={edit} />
                : <Group key={i} node={child} test={test} change={edit} />
        })}
        <div className="row">
            <Picker text="＋ 经历" choose={id => append('EVT?[' + id + ']')} />
            <Picker kind="TLT" text="＋ 天赋" choose={id => append('TLT?[' + id + ']')} />
            <button className="link" onClick={() => append('INT>0')}>＋ 数值</button>
            {items.length > 0 && <button className="link" onClick={() => append({ op: op === '&' ? '|' : '&', items: ['INT>0', 'STR>0'] })}>＋ 条件组</button>}
        </div>
    </div>
}

export function Conditions({ text, change, branch = false, exclude = false }: {
    text?: string; change: (value: string | null) => void; branch?: boolean; exclude?: boolean
}) {
    return <Group node={text ? expression(text) : undefined} test={!branch} join={exclude ? '|' : '&'}
        change={e => change(e ? encode(e) : null)} />
}
