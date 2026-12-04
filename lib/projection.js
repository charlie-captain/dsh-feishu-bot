import { z } from 'zod'
import { truncate } from './security.js'

export function userMessagePreview(text) {
  return truncate(text.replace(/\s+/gu, ' ').trim(), 120)
}

/** Resolve against the event boundary: a committed batch can already include later messages. */
export function userMessageAt(state, seq = Infinity) {
  return state?.userMessages?.findLast(message => message.seq <= seq)
}

export function initialState() {
  return { turn: null, text: '', completed: [], userMessages: [] }
}

/** Only human input previews and final visible model text are eligible for cards. */
export function fold(state, event) {
  if (event.type === 'user/message') {
    const message = event.data
    if (message.role !== 'user' || message.source?.kind !== 'user') return state
    const text = userMessagePreview(message.content.filter(block => block.type === 'text').map(block => block.text).join('\n'))
    return { ...state, userMessages: [...state.userMessages, { seq: event.seq, turn: state.turn, text }].slice(-32) }
  }
  if (event.type === 'turn/start') return { ...state, turn: event.data.turn, text: '' }
  if (event.type === 'assistant/message' && event.data.turn === state.turn) {
    const message = event.data.message
    if (message.role !== 'assistant' || message.source?.kind !== 'model' || event.data.interrupted) return state
    const text = message.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim()
    return { ...state, text }
  }
  if (event.type === 'turn/end') {
    return {
      ...state, turn: null, text: '',
      // A whole committed batch may already be visible during its first callback.
      // Keep exact seq keys so a later turn's answer cannot be used for this turn.
      completed: [...state.completed, {
        seq: event.seq, turn: event.data.turn,
        text: event.data.turn === state.turn ? state.text : '',
      }].slice(-16),
    }
  }
  return state
}

export const projectionDefinition = {
  key: 'feishuBotState', stateVersion: 2,
  stateSchema: z.object({
    turn: z.number().nullable(), text: z.string(),
    completed: z.array(z.object({ seq: z.number(), turn: z.number(), text: z.string() })),
    userMessages: z.array(z.object({ seq: z.number(), turn: z.number().nullable(), text: z.string() })),
  }),
  init: initialState, apply: fold,
}
