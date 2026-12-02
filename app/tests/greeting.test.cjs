const { test } = require('node:test');
const assert = require('node:assert/strict');
const { getTimeBasedGreeting } = require('../src/utils/getTimeBasedGreeting.ts');

const samples = [
  ['04:59:59', 'Good Night'], ['05:00:00', 'Good Morning'], ['11:59:59', 'Good Morning'],
  ['12:00:00', 'Good Afternoon'], ['16:59:59', 'Good Afternoon'], ['17:00:00', 'Good Evening'],
  ['20:59:59', 'Good Evening'], ['21:00:00', 'Good Night'], ['00:00:00', 'Good Night'],
];
test('all four greetings change at their exact society-time boundaries', () => {
  for (const [time, expected] of samples) {
    assert.equal(getTimeBasedGreeting('Asia/Kolkata', new Date('2026-11-27T' + time + '+05:30')).text, expected);
  }
});
test('timezone changes classify the same instant independently of the device timezone', () => {
  const date = new Date('2026-11-27T06:31:00Z');
  assert.deepEqual(getTimeBasedGreeting('Asia/Kolkata', date), { text: 'Good Afternoon', icon: 'sunny-outline' });
  assert.deepEqual(getTimeBasedGreeting('America/New_York', date), { text: 'Good Night', icon: 'moon-outline' });
  assert.deepEqual(getTimeBasedGreeting('invalid timezone', date), getTimeBasedGreeting(undefined, date));
});
