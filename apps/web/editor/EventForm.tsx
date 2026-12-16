import { useContext } from 'react'
import type { Event, EventBranch, EventGrade } from '@remake/data'
import { Conditions, NumberField, Picker, Workspace } from './Conditions'
import { effects, names, original, placements, type Edit, type Fields } from './model'
import type { audit } from './audit'

type Index = ReturnType<typeof audit>

function Branches({ list, change }: { list: EventBranch[]; change: (v: EventBranch[] | null) => void }) {
    const { catalog, go } = useContext(Workspace)
    return <section>
        <div className="line"><h2>后续分支 · {list.length}</h2>
            <Picker text="＋ 分支" choose={event => change([...list, { condition: 'LIF>0', event }])} /></div>
        <p>先应用效果，再从上往下命中第一条。直接进入目标，跳过目标的准入和排除。</p>
        {list.map((b, i) => {
            function patch(delta: Partial<EventBranch>) {
                change(list.map((item, j) => j === i ? { ...item, ...delta } : item))
            }
            function move(d: number) {
                const copy = [...list]
                copy.splice(i, 1)
                copy.splice(i + d, 0, b)
                change(copy)
            }
            return <div key={i} className="branch">
                <div className="row">
                    <b>{i + 1}</b><button className="link cut" onClick={() => go(b.event)}>#{b.event} {catalog.events.get(b.event)?.event ?? '找不到目标'}</button>
                    <Picker text="更换" choose={event => patch({ event })} />
                    <button className="push" disabled={!i} onClick={() => move(-1)}>↑</button>
                    <button disabled={i + 1 === list.length} onClick={() => move(1)}>↓</button>
                    <button onClick={() => change(list.length === 1 ? null : list.filter((_, j) => j !== i))}>移除</button>
                </div>
                <Conditions branch text={b.condition} change={v => patch({ condition: v ?? '' })} />
            </div>
        })}
    </section>
}

function Pool({ id, change, age }: { id: number; change: (pool: NonNullable<Edit['pool']>) => void; age: number }) {
    const { catalog } = useContext(Workspace)
    const rows = placements(catalog.ages, id)
    const max = Math.max(...catalog.ages.keys())
    return <section>
        <div className="line"><h2>年龄池 · {rows.length} 段</h2>
            <button className="link" disabled={!catalog.ages.has(age)} onClick={() => change([...rows, { from: age, to: age, layer: 1, weight: 1 }])}>＋ 加入 {age} 岁</button>
        </div>
        <p>层号从 1 开始，首个有合格候选的层参与抽取。同层内按权重分配概率，重复项会累加。</p>
        {!!rows.length && <div className="pool">
            <div><span>起始岁</span><span>截止岁</span><span>层号</span><span>权重</span><span /></div>
            {rows.map((r, i) => {
                function patch(delta: Partial<typeof r>) {
                    change(rows.map((item, j) => j === i ? { ...item, ...delta } : item))
                }
                return <div key={i} className={r.from <= age && age <= r.to ? 'active' : ''}>
                    <NumberField name="起始岁" value={r.from} change={from => patch({ from, to: Math.max(r.to, from) })} min={0} max={max} />
                    <NumberField name="截止岁" value={r.to} change={to => patch({ to, from: Math.min(r.from, to) })} min={0} max={max} />
                    <NumberField name="层号" value={r.layer} change={layer => patch({ layer })} min={1} max={64} />
                    <NumberField name="权重" decimal value={r.weight} change={weight => patch({ weight })} min={Number.MIN_VALUE} max={Number.MAX_SAFE_INTEGER} />
                    <button aria-label="移除年龄段" className="link" onClick={() => change(rows.filter((_, j) => i !== j))}>×</button>
                </div>
            })}
        </div>}
    </section>
}

export function EventForm({ e, edit, reset, modified, index, age, related }: {
    e: Event; edit: (v: Edit) => void; reset: () => void; modified: boolean; index: Index; age: number; related: () => void
}) {
    const fields = (fields: Fields) => edit({ fields })
    const issues = index.issues.get(e.id)
    const peers = index.related(e.id).ids
    return <>
        <div className="line title">
            <h1>事件 <code>#{e.id}</code></h1>
            {modified && <button onClick={reset}>{original.events.has(e.id) ? '恢复原版' : '删除新增事件'}</button>}
            <span className="push muted">{index.agesOf.get(e.id)?.size ?? 0} 个年龄 · {index.incoming.get(e.id)?.length ?? 0} 处引用</span>
        </div>
        {!!issues && <div className="notice">{issues.map(i => <div key={i.note}><b>{i.kind}</b>　{i.note}</div>)}</div>}
        <section>
            <div className="line"><h2>事件正文</h2>
                <select aria-label="稀有度" value={e.grade} onChange={ev => fields({ grade: Number(ev.target.value) as EventGrade })}>
                    {['普通', '稀有', '史诗', '传说'].map((txt, n) => <option key={n} value={n}>{txt}</option>)}
                </select>
            </div>
            <textarea aria-label="事件正文" value={e.event} rows={2} onChange={ev => fields({ event: ev.target.value })} />
            <details open={!!e.postEvent || !!e.format || undefined}><summary>追加文案与年份替换</summary>
                <textarea aria-label="追加文案" placeholder="没有接续分支时显示" value={e.postEvent ?? ''} onChange={ev => fields({ postEvent: ev.target.value || null })} />
                <label><input type="checkbox" checked={!!e.format} onChange={ev => fields({ format: ev.target.checked || null })} /> 替换文案中的 {'{CurrentYear}'} 为当前年份</label>
            </details>
        </section>
        <section>
            <div className="line"><h2>随机入口</h2>
                <label><input type="checkbox" checked={!!e.NoRandom} onChange={ev => fields({ NoRandom: ev.target.checked || null })} /> 禁止随机抽取</label>
            </div>
            {e.NoRandom && <p className="amber">目前仅可由分支或手动触发，以下条件不参与判断。</p>}
            <div className="line"><h3>准入条件</h3><small>满足才可入选</small>
                {!!peers.length && <button className="link push" onClick={related}>比较 {peers.length} 条同类规则 →</button>}
            </div>
            <Conditions text={e.include} change={include => fields({ include })} />
            <div className="line"><h3>排除条件</h3><small>满足就不能入选</small></div>
            <Conditions exclude text={e.exclude} change={exclude => fields({ exclude })} />
        </section>
        <section>
            <h2>发生效果</h2>
            <div className="stats">{effects.map(k => <label key={k}>{names[k]}
                <NumberField name={'变化量' + names[k]} value={e.effect?.[k] ?? 0} change={v => {
                    const effect: Record<string, number> = { ...e.effect }
                    if (v) effect[k] = v
                    else delete effect[k]
                    fields({ effect: Object.keys(effect).length ? effect : null })
                }} />
            </label>)}</div>
        </section>
        <Branches list={e.branch ?? []} change={branch => fields({ branch })} />
        <Pool id={e.id} change={pool => edit({ pool })} age={age} />
    </>
}
