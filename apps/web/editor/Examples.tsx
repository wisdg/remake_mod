import { useContext, useRef, useState } from 'react'
import type { TracedScene } from '../src/mod/trace'
import { describeDifference, type Difference, type Replay } from './replay'
import type { Example, Report } from './checks'
import { Workspace } from './Conditions'

type Props = { list: Example[]; reports: Report[]; update: (examples: Example[]) => void }
export function Examples({ id, scene, list, reports, update, load }: Props & {
    id: number; scene: TracedScene; load: (example: Example) => void
}) {
    const { catalog } = useContext(Workspace)
    const [name, set] = useState('')
    const [fixed, setFixed] = useState(false)
    const canReplay = !!scene.origin && !!scene.trace?.length && !scene.detached
    const modal = useRef<HTMLDialogElement>(null)
    const age = scene.state.props.current.age + 1
    function keep(possible: boolean) {
        update([...list, { name: name.trim() || age + ' 岁', scene, id, possible, path: canReplay && !fixed }])
        modal.current?.close()
    }
    return <div className="examples">
        <div className="line">
            <h3>回归用例 · {list.length}</h3>
            <button className="link" disabled={scene.state.life < 1} onClick={() => { set(''); setFixed(false); modal.current!.showModal() }}>＋ 记录预期</button>
        </div>
        {list.map((o, i) => {
            const r = reports[i]
            return <div key={i} className="review">
                <div className="line">
                    <button className="link" disabled={!catalog.events.has(o.id)} onClick={() => load(o)}>{o.name} · #{o.id} ↗</button>
                    <button aria-label="删除用例" className="link" onClick={() => update(list.filter((_, j) => j !== i))}>×</button>
                </div>
                <small>{o.path ? '重走路径' : '固定快照'} · {o.possible ? '应有机会' : '不应发生'}　</small>
                {r ? <span className={r.state === '通过' ? 'yes' : 'amber'}>{r.state} · {r.text}</span> : '暂停'}
            </div>
        })}
        <dialog ref={modal}>
            <div className="line"><h2>记录 #{id} 在 {age} 岁的预期</h2><button onClick={() => modal.current!.close()}>取消</button></div>
            <input type="text" autoFocus placeholder="用例名，如离婚后仍可触发回忆" aria-label="用例名" value={name} onChange={e => set(e.target.value)} />
            {canReplay && <div className="row">
                <label><input type="radio" checked={!fixed} onChange={() => setFixed(false)} /> 从开局重走 {scene.trace!.length} 年</label>
                <label><input type="radio" checked={fixed} onChange={() => setFixed(true)} /> 固定快照</label>
            </div>}
            <p>{canReplay && !fixed ? '复用原主事件和随机属性。若年龄落点、分支或生死改变，报告路径中断。其余属性按新规则重算。' :
                '仅用这份快照试算下一年，忽略更早年份的修改。'}用例和存档副本只保存在此浏览器。</p>
            <div className="row"><button onClick={() => keep(false)}>不应发生</button>
                <button onClick={() => keep(true)}>应有机会</button></div>
        </dialog>
    </div>
}

export function PathCheck({ result, saved, years, locate, inspect }: {
    result: Replay; saved: Replay; years: number; locate: (d: Difference) => void; inspect: (s: TracedScene) => void
}) {
    if (result.kind === 'unknown') return <p className="amber">{result.reason}</p>
    const blocked = result.kind === 'blocked'
    const status = (r: Replay) => r.kind === 'unknown' ? '待复核' : r.kind === 'blocked'
        ? r.stop.step.entry + ' 岁中断' : r.first ? '走通，有变化' : '可走通'
    const difference = (d: Difference, title: string) => <div className="review">
        <span>{title} · {describeDifference(d)}</span>
        <button className="link" onClick={() => locate(d)}>查看当年 →</button>
    </div>
    return <div className="path-check">
        <div className="line"><h3>从开局重走 · {years} 年</h3><small>按原选择</small></div>
        <div className="row"><small>已保存 · {status(saved)}</small>→
            <b className={blocked || result.first ? 'amber' : 'yes'}>草稿 · {status(result)}</b></div>
        {saved.kind === 'blocked' && !blocked && <p>已保存版本在 #{saved.stop.step.events[0]} 中断。下方两版概率都以当前快照为起点。</p>}
        {result.first && difference(result.first, '首次变化')}
        {blocked && difference(result.stop, '中断位置')}
        {!blocked && result.first && <button className="link" onClick={() => inspect(result.scene)}>载入重走后的处境 →</button>}
        {(blocked || result.first) && <p>当前概率仍按原快照计算。路径用例会使用重走的结果。</p>}
    </div>
}
