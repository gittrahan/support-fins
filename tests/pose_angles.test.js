// The X / Y / Z rotation fields on the stats card (web/poseangles.js, ui/rotatefields.js).
import { assert, assertEquals } from 'jsr:@std/assert';
import * as THREE from '../web/vendor/three/three.module.js';
import { anglesFromQuat, quatFromAngles, samePose, tidyAngle } from '../web/poseangles.js';

const three = (a) => new THREE.Quaternion().setFromEuler(
  new THREE.Euler(...a.map(THREE.MathUtils.degToRad), 'ZYX')).toArray();

Deno.test('pose angles: X, then Y, then Z about the plate, as three.js has it', () => {
  for (let x = -180; x <= 180; x += 30) for (let y = -180; y <= 180; y += 30) for (let z = -180; z <= 180; z += 30) {
    assert(samePose(quatFromAngles([x, y, z]), three([x, y, z])), `${x} ${y} ${z}`);
  }
});

Deno.test('pose angles: read back they make the same pose, Y at 90 included', () => {
  for (let x = -180; x <= 180; x += 15) for (let y = -180; y <= 180; y += 15) for (let z = -180; z <= 180; z += 15) {
    const q = quatFromAngles([x, y, z]), a = anglesFromQuat(q);
    assert(samePose(q, quatFromAngles(a)), `${x} ${y} ${z} -> ${a}`);
  }
});

Deno.test('pose angles: a turn about one axis reads as that axis alone', () => {
  for (let k = 0; k < 3; k++) for (let d = -179; d <= 180; d++) {
    const a = [0, 0, 0];
    a[k] = d;
    assertEquals(anglesFromQuat(quatFromAngles(a)), a);
  }
});

Deno.test('pose angles: near 90 is not called 90', () => {
  assertEquals(anglesFromQuat(quatFromAngles([89.7, 0, 0])), [89.7, 0, 0]);
  assertEquals(anglesFromQuat(quatFromAngles([0, 89.98, 0])), [0, 89.98, 0]);
});

Deno.test('pose angles: Z spins on the plate whatever X and Y are', () => {
  const up = (a) => new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion(...quatFromAngles(a))).z;
  for (const z of [0, 37, 90, 200]) assert(Math.abs(up([50, 20, z]) - up([50, 20, 0])) < 1e-12);
});

Deno.test('pose angles: wrapped into (-180, 180], to the hundredth', () => {
  assertEquals([270, 181, -180, 360, -0.001, 12.345678].map(tidyAngle), [-90, -179, 180, 0, 0, 12.35]);
});

Deno.test('rotation fields: on the page, and named in every locale', async () => {
  const html = await Deno.readTextFile(new URL('../web/index.html', import.meta.url));
  for (const a of ['x', 'y', 'z']) assert(html.includes(`id="pose-${a}"`));
  const keys = ['Rotation', 'Step', "The part's angle about the plate's X, Y and Z. Type a value, or click − and +; hold to keep turning."];
  for (const key of keys) assert(html.includes(key), key);
  for (const lang of ['de', 'nl', 'pt', 'zh', 'ar']) {
    const { default: dict } = await import(`../web/i18n/${lang}.js`);
    for (const key of keys) assert(dict[key] && dict[key] !== key, `${lang}: ${key}`);
  }
});
