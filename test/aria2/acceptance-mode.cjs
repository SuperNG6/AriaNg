'use strict';
const assert = require('node:assert/strict');

function assertExpectedNative(version, expected) {
    assert(expected === '0' || expected === '1', 'Set EXPECT_NATIVE=0 or EXPECT_NATIVE=1');
    const features = version && version.enabledFeatures;
    assert(Array.isArray(features) && features.every((feature) => typeof feature === 'string'),
        'Invalid aria2.getVersion enabledFeatures');
    const native = features.includes('BitTorrent File Filter');
    assert.strictEqual(native, expected === '1',
        'aria2 capability does not match EXPECT_NATIVE=' + expected);
    return native;
}

module.exports = {assertExpectedNative};
