jest.mock('@companion-module/base', () => ({ combineRgb: jest.fn() }))
const feedbacks = require('../feedbacks')
test.each([
	[true, true, true], [true, false, false],
	[false, false, true], [false, true, false],
	['unknown', true, false], ['unknown', false, false],
	[undefined, true, false], [undefined, false, false],
	[false, 'false', true], [true, 'true', true]
])('reported state %s matches requested feedback %s: %s', async (state, option, expected) => {
	const m = {
		setFeedbackDefinitions: jest.fn(),
		getVariableValue: () => state,
		log: jest.fn()
	}
	await feedbacks(m)
	const def = m.setFeedbackDefinitions.mock.calls[0][0].PowerState
	expect(def.callback({ options: { power: option } })).toBe(expected)
})
