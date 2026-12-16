'use strict';
const { createHash } = require('crypto');

// A digest is only a progress hint. It never authorizes an input, refreshes
// an old observation or proves completion. No retained screenshots or polling
// outside an active, consented request. Slow desktops get a bounded retry.
async function observeFrame({ read, feedback, assertActive, now = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  let previous;
  for (let attempt = 0; ; attempt++) {
    assertActive();
    const capturedAt = now();
    const { image, targets } = await read();
    assertActive();
    const frameId = createHash('sha256').update(image).digest('hex');
    const remaining = feedback ? feedback.deadline - now() : 0;
    // During navigation the first difference is often an intermediate frame.
    // Require a second matching sample, or give the page its full budget.
    if (!feedback || remaining <= 0 || attempt >= 2 ||
        (frameId !== feedback.before && (!feedback.navigation || previous === frameId))) {
      return { image, targets, frameId, capturedAt };
    }
    previous = frameId;
    await wait(attempt === 1 ? remaining : Math.min(remaining, feedback.navigation ? 110 : 42));
  }
}

function expectFeedback(session, observation, navigation = false) {
  if (session.adaptive) session.feedback = {
    before: observation.frameId, navigation, deadline: Date.now() + (navigation ? 600 : 200),
  };
}

module.exports = { observeFrame, expectFeedback };
