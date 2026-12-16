const { observeFrame, expectFeedback } = require('../../desktop-app/src/miraFrameFeedback')
const { createHash } = require('crypto')
const hash = value => createHash('sha256').update(value).digest('hex')

function scenario(images, navigation = false) {
  let time = 0, active = true
  const read = jest.fn(async () => ({ image: images.shift(), targets: [] }))
  const options = {
    read, feedback: { before: hash('old'), navigation, deadline: navigation ? 600 : 200 },
    assertActive: () => { if (!active) throw new Error('Stopped') },
    now: () => time, wait: jest.fn(async ms => { time += ms }),
  }
  return { options, stop: () => { active = false } }
}
test('immediate change does not pay the old fixed delay', async () => {
  const { options } = scenario(['new'])
  expect(await observeFrame(options)).toMatchObject({ capturedAt: 0, frameId: hash('new') })
  expect(options.wait).not.toHaveBeenCalled()
})
test('unchanged response is sampled again locally with a hard ceiling', async () => {
  const { options } = scenario(['old', 'old', 'old'])
  expect(await observeFrame(options)).toMatchObject({ capturedAt: 200, frameId: hash('old') })
  expect(options.read).toHaveBeenCalledTimes(3)
})
test('transient navigation frames are not mistaken for a settled page', async () => {
  const { options } = scenario(['spinner', 'loading', 'page'], true)
  expect(await observeFrame(options)).toMatchObject({ capturedAt: 600, image: 'page' })
  expect(await observeFrame(scenario(['page', 'page'], true).options)).toMatchObject({ capturedAt: 110, image: 'page' })
})
test('stop prevents a second capture and legacy apps keep their delays', async () => {
  const { options, stop } = scenario(['old'])
  options.wait.mockImplementationOnce(async () => stop())
  await expect(observeFrame(options)).rejects.toThrow('Stopped')
  expect(options.read).toHaveBeenCalledTimes(1)
  const legacy = {}
  expectFeedback(legacy, { frameId: 'old' })
  expect(legacy.feedback).toBeUndefined()
})
