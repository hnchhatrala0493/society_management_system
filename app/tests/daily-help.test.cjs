const { test } = require('node:test');
const assert = require('node:assert/strict');
const { duration, helperInput, helperProblem, monthRange, moveMonth, workingDays } = require('../src/utils/dailyHelp.ts');

const form = (extra = {}) => ({ fullName: 'Mina Helper', mobile: '98222 00001', helperType: 'COOK', otherWork: '', address: '', identityType: '', identityNumber: '', contactName: '', contactMobile: '', days: [], arrival: '', departure: '', ...extra });

test('the form accepts the required fields alone and explains what is missing', () => {
  assert.equal(helperProblem(form()), '');
  for (const [extra, text] of [[{ fullName: ' ' }, /full name/], [{ mobile: '12345' }, /10-digit/], [{ helperType: '' }, /kind of help/], [{ helperType: 'OTHER' }, /kind of work/], [{ identityType: 'AADHAAR', identityNumber: '1234' }, /12 digits/],
    [{ identityType: 'PAN' }, /document number/], [{ contactName: 'Ravi' }, /both/], [{ arrival: '25:00' }, /HH:MM/]]) assert.match(helperProblem(form(extra)), text);
});
test('an identity on file is kept unless it is changed or removed', () => {
  assert.equal(helperProblem(form({ identityType: 'PAN' }), 'PAN'), '');
  assert.ok(!('identityType' in helperInput(form({ identityType: 'PAN' }), 'PAN')));
  assert.equal(helperInput(form({ identityNumber: 'left over' }), 'PAN').identityType, null);
  assert.equal(helperInput(form({ identityType: 'PAN', identityNumber: 'ABCDE1234F' })).identityNumber, 'ABCDE1234F');
});
test('the request clears what was emptied', () => {
  const input = helperInput(form({ otherWork: 'left over', contactName: 'Ravi', contactMobile: '9822200099', days: ['MON'] }));
  assert.deepEqual([input.otherWorkType, input.address, input.preferredArrivalTime, input.emergencyContact.name, input.workingDays], [null, null, null, 'Ravi', ['MON']]);
});
test('months, durations and days', () => {
  assert.deepEqual([moveMonth('2026-01', -1), moveMonth('2026-12', 1)], ['2025-12', '2027-01']);
  assert.deepEqual(monthRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
  assert.deepEqual([duration(null), duration(45), duration(60), duration(95)], ['Inside now', '45 min', '1 h', '1 h 35 min']);
  assert.deepEqual([workingDays(['MON', 'WED']), workingDays(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'])], ['Mon, Wed', 'Every day']);
});
