'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {assertExpectedNative} = require('./aria2/acceptance-mode.cjs');

const nativeVersion = {version: '1.37.0', enabledFeatures: ['BitTorrent', 'BitTorrent File Filter']};
const legacyVersion = {version: '1.37.0', enabledFeatures: ['BitTorrent', 'BitTorrent File Filter Beta']};
assert.strictEqual(assertExpectedNative(nativeVersion, '1'), true);
assert.strictEqual(assertExpectedNative(legacyVersion, '0'), false);
assert.throws(() => assertExpectedNative(nativeVersion, '0'), /capability does not match/);
assert.throws(() => assertExpectedNative(legacyVersion, '1'), /capability does not match/);
for (const value of [null, {}, {enabledFeatures: null}, {enabledFeatures: ['BitTorrent', 0]}]) {
    assert.throws(() => assertExpectedNative(value, '1'), /Invalid aria2.getVersion/);
}
assert.throws(() => assertExpectedNative(nativeVersion, undefined), /Set EXPECT_NATIVE/);

// These invalid invocations must fail before creating directories or accessing Docker.
const run = path.join(__dirname, 'aria2', 'run.sh');
for (const [expected, image, message] of [
    ['', 'superng6/aria2@sha256:' + '1'.repeat(64), /Set EXPECT_NATIVE/],
    ['auto', 'superng6/aria2@sha256:' + '1'.repeat(64), /Set EXPECT_NATIVE/],
    ['1', 'superng6/aria2:latest', /immutable/],
    ['0', 'superng6/aria2:latest', /immutable/],
    ['1', 'superng6/aria2@sha256:123', /immutable/]
]) {
    // Even if the production guard regresses, never touch a real Docker daemon or create fixtures.
    const result = spawnSync('bash', ['-c',
        'docker() { exit 91; }; mktemp() { exit 92; }; export -f docker mktemp; exec bash "$1"',
        'guard-test', run], {
        env: {...process.env, EXPECT_NATIVE: expected, ARIA2_IMAGE: image}, encoding: 'utf8'
    });
    assert.strictEqual(result.status, 2, result.stderr);
    assert.match(result.stderr, message);
}
console.log('PASS explicit BT acceptance mode, exact native capability and immutable image guards');
