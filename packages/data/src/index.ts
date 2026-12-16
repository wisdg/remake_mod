import edits from '../event-edits.json'
import { applyEdits, type Edits } from './edits'

export const { ages, events } = applyEdits(edits as Edits)
export { ages as age, events as event }
export * from '../dist/achievement'
export { default as achievements } from '../dist/achievement'
export * from '../dist/age'
export * from '../dist/character'
export { default as characters } from '../dist/character'
export * from '../dist/event'
export * from '../dist/specialthanks'
export { default as specialThanks } from '../dist/specialthanks'
export * from '../dist/talent'
export { default as talents } from '../dist/talent'
