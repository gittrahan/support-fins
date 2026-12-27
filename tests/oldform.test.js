// A session saved while "Brace walls above" was in cm comes back at the same height.
import { assertEquals } from 'jsr:@std/assert';
import { withTallRibs } from '../web/ui/oldform.js';

Deno.test('old settings: Brace walls above in cm reads as the same height in mm', () => {
  assertEquals(withTallRibs({ 'tall-ribs-height': '10', gap: '1' }), { 'tall-ribs-mm': '100', gap: '1' });
  assertEquals(withTallRibs({ 'tall-ribs-height': '80' }), { 'tall-ribs-mm': '800' });
  assertEquals(withTallRibs({ 'tall-ribs-height': '7.3' }), { 'tall-ribs-mm': '73' });
});

Deno.test('old settings: a new file, and one with nothing usable, are left alone', () => {
  assertEquals(withTallRibs({ 'tall-ribs-mm': '80' }), { 'tall-ribs-mm': '80' });
  assertEquals(withTallRibs({ gap: '1' }), { gap: '1' });
  assertEquals(withTallRibs({ 'tall-ribs-height': '' }), {});
});
