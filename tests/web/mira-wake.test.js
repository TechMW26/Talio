import { createMiraWakeEndpoint, isMiraWakeResult, isMiraWakePartial } from '@/lib/miraWakeWord'

const phrase = (word = 'mira', conf = .99, start = 0, end = .4) => ({ result: [{ word, conf, start, end }] })
test.each(['mira', 'MIRA', 'Mira'])('accepts a confident standalone wake name: %s', word => {
  expect(isMiraWakeResult(phrase(word))).toBe(true)
})
test.each(['meera', 'mirah', 'myra', 'mirra', 'mera', 'mirror', 'miracle', 'miriam'])('rejects similar words: %s', word => {
  expect(isMiraWakeResult(phrase(word))).toBe(false)
})
test.each([undefined, { partial: 'mira' }, phrase('mira', .96), phrase('mira', .5), phrase('mira', NaN), phrase('mira', 2), phrase('mira', .99, -1), phrase('mira', .99, 0, 2), phrase('mira', .99, 0, .1)])('rejects weak or malformed final results', value => {
  expect(isMiraWakeResult(value)).toBe(false)
})
test.each(['mira', 'hey mira', 'mirror'])('never wakes from partial speech: %s', text => {
  expect(isMiraWakePartial(text)).toBe(false)
})
test('does not wake from Mira mentioned within a sentence or goodbye', () => {
  expect(isMiraWakeResult({ result: [{ word: 'bye', conf: .99, start: 0, end: .3 }, { word: 'mira', conf: .99, start: .4, end: .8 }] })).toBe(false)
})

test('checks the full final transcript and rejects malformed words without throwing', () => {
  expect(isMiraWakeResult({ ...phrase(), text: ' MIRA ' })).toBe(true)
  expect(isMiraWakeResult({ ...phrase(), text: '[unk] mira' })).toBe(false)
  expect(isMiraWakeResult({ ...phrase(), text: 'mira please' })).toBe(false)
  expect(isMiraWakeResult(phrase(42))).toBe(false)
  expect(isMiraWakeResult(phrase('mira', .97, .1, .3))).toBe(true)
})

test.each([[16000, 512], [44100, 2048], [48000, 512]])(
  'only requests one early final after speech and sustained quiet at %i Hz in %i-sample blocks',
  (rate, size) => {
    const detector = createMiraWakeEndpoint(rate)
    const voice = new Float32Array(size).fill(.05)
    const silence = new Float32Array(size)
    const feed = (seconds, samples) => Array.from({ length: Math.ceil(rate * seconds / size) }, () => detector.advance(samples))
    expect(feed(10, silence).slice(-1)).toEqual(['skip'])
    expect(feed(.3, voice).every(action => !action)).toBe(true)
    detector.partial('mira')
    expect(feed(.26, silence)).not.toContain('finalize')
    expect(feed(4, silence).filter(action => action && action !== 'skip')).toEqual(['finalize', 'restart'])
    expect(feed(.3, voice).every(action => !action)).toBe(true)
    expect(feed(.5, silence)).not.toContain('finalize')
  }
)

test('continued speech, changed hypotheses and background noise suppress the early final', () => {
  const detector = createMiraWakeEndpoint(16000)
  const feed = (ms, level = 0) => detector.advance(new Float32Array(ms * 16).fill(level))
  feed(240, .03)
  detector.partial('mira')
  feed(250)
  feed(90, .04)
  expect(feed(120)).not.toBe('finalize')
  detector.partial('mira [unk]')
  expect(feed(260)).not.toBe('finalize')
  detector.reset()
  detector.partial('mira')
  for (let i = 0; i < 50; i++) expect(feed(40, .01)).not.toBe('finalize')
  expect(feed(400)).not.toBe('finalize')
  detector.reset()
  feed(40, .02)
  detector.partial('mira')
  expect(feed(400)).not.toBe('finalize')
})
