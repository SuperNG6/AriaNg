'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function fixture() {
    const callbacks = [];
    let service, closes = 0, focus = 'current-control';
    const modal = {opening: false, visible: false, display: 'none'};
    const root = {$evalAsync: callback => callbacks.push(callback)};
    const window = {
        document: {querySelector: selector => {
            assert.strictEqual(selector, '.sweet-alert.showSweetAlert');
            return modal.opening ? modal : null;
        }},
        getComputedStyle: element => ({display: element.display}),
        swal: {close: () => {
            closes++;
            // close removes showSweetAlert immediately, although the fade-out is still running.
            modal.opening = false;
            focus = 'previous-dialog-control';
        }}
    };
    const injected = {$window: window, $rootScope: root, $location: {}, $timeout: () => {},
        base64: {}, moment: {}, SweetAlert: {}, ariaNgConstants: {}, ariaNgLocalizationService: {}};
    const angular = {module: () => ({factory: (name, args) => {
        assert.strictEqual(name, 'ariaNgCommonService');
        service = args[args.length - 1](...args.slice(0, -1).map(key => {
            assert(Object.prototype.hasOwnProperty.call(injected, key), 'unexpected dependency ' + key);
            return injected[key];
        }));
    }})};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/scripts/services/ariaNgCommonService.js'), 'utf8'), {angular});
    return {service, modal, root,
        open: () => { modal.opening = true; modal.display = 'block'; },
        drain: () => { while (callbacks.length) callbacks.shift()(); },
        closes: () => closes, focus: () => focus};
}

// No modal is present, or the previous modal is already hidden: never start a new fade-out or restore old focus.
{
    const f = fixture();
    f.service.closeAllDialogs(); f.drain();
    assert.strictEqual(f.closes(), 0);
    assert.strictEqual(f.focus(), 'current-control');
    // SweetAlert can leave a stale show/visible class when another timer hid its DOM.
    f.modal.opening = true;
    f.modal.display = 'none';
    f.service.closeAllDialogs(); f.drain();
    assert.strictEqual(f.closes(), 0);
}

// The opening class is set immediately; visible is delayed by 500ms. Close both stages, and only once.
for (const visible of [false, true]) {
    const f = fixture();
    f.open(); f.modal.visible = visible;
    f.service.closeAllDialogs();
    f.service.closeAllDialogs();
    assert.strictEqual(f.closes(), 0, 'same evalAsync scheduling as angular-sweetalert');
    f.drain();
    assert.strictEqual(f.closes(), 1, 'do not restart an existing fade-out');
    f.service.closeAllDialogs(); f.drain();
    assert.strictEqual(f.closes(), 1);
}

// Apply the guard at the original scheduled operation, preserving preceding/subsequent swal operations.
{
    const f = fixture();
    f.root.$evalAsync(f.open);
    f.service.closeAllDialogs(); f.drain();
    assert.strictEqual(f.closes(), 1, 'a preceding queued modal must still close on route change');
}
{
    const f = fixture();
    f.service.closeAllDialogs();
    f.root.$evalAsync(f.open);
    f.drain();
    assert.strictEqual(f.closes(), 0, 'a later modal belongs to the new route');
    assert.strictEqual(f.modal.opening, true);
}

console.log('PASS dialog close guard, opening/visible/closing, focus and FIFO lifecycle');
