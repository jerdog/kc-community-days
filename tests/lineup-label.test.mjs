// The homepage button that opens the full community list on phones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showCommunitiesLabel } from '../src/lib/year.js';

test('the button names the previous year while that year’s communities are listed', () => {
  assert.equal(showCommunitiesLabel({ year: 2031 }, { year: 2030 }, 12), 'Show 2030 communities');
});

test('the button counts this year’s communities once there are some', () => {
  const y = { year: 2031 };
  assert.equal(showCommunitiesLabel(y, y, 12), 'Show all 12 communities');
});
