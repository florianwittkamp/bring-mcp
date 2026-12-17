import { BringClient } from '../src/bringClient';

it('constructs the real bring-shopping client without making a network request', () => {
  expect(new BringClient('test@example.com', 'test')).toBeInstanceOf(BringClient);
});
