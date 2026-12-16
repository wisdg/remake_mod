import { useContext, useLayoutEffect, useRef, useState } from 'react'
import type { TracedScene } from '../src/mod/trace'
import { Workspace } from './Conditions'
import { follow, type Prediction } from './scenes'
import { label } from './model'
import { ageGraph } from './ageGraph'
import './ageGraph.css'

const percent = (p: number) => Number((p * 100).toFixed(2)) + '%'
const short = (s: string) => s.length > 16 ? s.slice(0, 16) + '…' : s

export function Timeline({ scene, id, prediction, step, back, demo }: {
    scene: TracedScene; id: number; prediction?: Prediction; step: (next: TracedScene) => void
    back?: () => void; demo: () => void
}) {
    const { catalog, go } = useContext(Workspace)
    const [choice, choose] = useState('')
    const [all, expand] = useState(false)
    const viewport = useRef<HTMLDivElement>(null)
    const outcomes = prediction?.outcomes ?? []
    const outcome = outcomes.find(o => o.chain.join() === choice) ?? outcomes[0]
    const graph = ageGraph(scene, catalog, id, all, outcome)
    const options = [...(prediction?.probabilities ?? [])].sort((a, b) => b[1] - a[1])
    const ended = scene.state.life < 1
    const last = graph.nodes.at(-1)
    useLayoutEffect(() => {
        const el = viewport.current!
        el.scrollLeft = (last?.x ?? 0) - el.clientWidth / 2
        el.scrollTop = el.scrollHeight
    }, [scene, all, last?.x])
    return <div className="time">
        <div className="row time-tools">
            <b>年龄图</b>
            <button onClick={demo}>中考示例</button>
            <label><input type="checkbox" checked={all} onChange={e => expand(e.target.checked)} /> 展开所有年份</label>
            <small>单局轨迹 · 虚线省略年份 · <span className="reverse">蓝线表示年龄修正</span></small>
            <span className="push" />
            {!!options.length && <select aria-label="选择试算主事件" value={outcome?.chain[0] ?? ''} onChange={e => {
                choose(''); go(Number(e.target.value))
            }}>
                <option disabled value="">选择主事件 · {options.length} 个候选</option>
                {options.map(([n, p]) => <option value={n} key={n}>#{n} {short(label('EVT', n, catalog))} · {percent(p)}</option>)}
            </select>}
            {outcomes.length > 1 && <select aria-label="选择分支结果" value={outcome?.chain.join()} onChange={e => choose(e.target.value)}>
                {outcomes.map(o => <option key={o.chain.join()} value={o.chain.join()}>{o.chain.join(' → ')} · {percent(o.p)}</option>)}
            </select>}
            <button disabled={!back} onClick={back}>退回一步</button>
            <button className="secondary" disabled={!outcome || ended} onClick={() => {
                if (outcome) { step(follow(scene, outcome)); choose('') }
            }}>{ended ? '人生已结束' : '推演一年'}</button>
        </div>
        <div className="time-scroll" ref={viewport} tabIndex={0} aria-label="按年龄排列的事件">
            <div className="drawing" style={{ width: graph.width, height: graph.height }}>
                <div className="axis">{graph.ages.map(n => <b key={n}>{n === -1 ? '出生前' : n + ' 岁'}</b>)}</div>
                <svg aria-hidden="true" width={graph.width} height={graph.height}>
                    <defs>
                        <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                            <path d="M0 0L8 4L0 8Z" fill="currentColor" />
                        </marker>
                    </defs>
                    {graph.edges.map(({ path, delta, mid, omitted, labelX }, i) => <g key={i} className={delta ? 'reverse' : ''}>
                        <path d={path} markerEnd="url(#arrow)" strokeWidth={delta ? 2 : 1.5}
                            stroke="currentColor" fill="none" strokeDasharray={omitted ? '4 3' : undefined} />
                        {delta < 0 && <text x={labelX} y={mid} dy="0.35em" textAnchor="middle">← 倒流 {Math.abs(delta)} 年</text>}
                    </g>)}
                </svg>
                {graph.nodes.map((node, i) => <div key={i} className={'chain' + (node.preview ? ' preview' : '')}
                    style={{ left: node.x - 78, top: node.y, height: node.h }} data-age={node.entry}>
                    {node.landing ? <div className="landing">落在 {node.entry} 岁<small>本次不抽取事件</small></div>
                        : !node.events.length ? <div className="landing">{prediction ? '所选事件未入选' : '试算暂停'}</div>
                        : node.events.map((n, j) => {
                            const e = catalog.events.get(n)
                            return <button key={j} className={'node grade-' + (e?.grade ?? 0)}
                                aria-pressed={n === id} disabled={!e}
                                title={'#' + n + ' ' + (e?.event ?? '已删除') + ' · 实际年龄 ' + node.actual}
                                onClick={() => go(n)}>
                                <small><code>#{n}</code> {j ? '↓ 分支' : node.instant ? '即时插入' :
                                    node.preview && outcome ? '试算 ' + (prediction?.exact ? '' : '约 ') + percent(outcome.p) :
                                    node.referenced ? '条件引用' : node.entry !== node.actual ? '实际 ' + node.actual + ' 岁' : ''}</small>
                                <span>{e?.event ?? '已删除'}</span>
                            </button>
                        })}
                </div>)}
                {!last && <p>没有可显示的年度记录</p>}
            </div>
        </div>
    </div>
}
