'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

function setup(capability) {
    let controller;
    const scope = {
        historyCapability: capability,
        $on: function (name, callback) { scope.destroy = callback; }
    };
    const requests = [];
    const rpc = {};
    ['getVersion', 'getDownloadHistory', 'getDownloadHistoryDetail', 'removeDownloadHistory', 'purgeDownloadHistory'].forEach(function (name) {
        rpc[name] = function (context) { requests.push({name, context}); };
    });
    let confirmation;
    vm.runInNewContext(fs.readFileSync('src/scripts/controllers/history.js','utf8'), {
        angular: {
            module: () => ({controller: (name, definition) => { controller = definition[definition.length - 1]; }}),
            copy: (value) => JSON.parse(JSON.stringify(value)), isArray: Array.isArray
        },
        Date, Number, Object, String
    });
    controller(scope, () => () => 'formatted date', rpc, {
        // Actual AriaNg confirm invokes a callback with NO arguments on confirmation.
        confirm: (title, text, type, callback) => { confirmation = callback; }
    });
    return {scope, requests, confirm: () => confirmation()};
}
function item(id) {
    return {id, endedAtMs: '1798774320000', status: 'completed'};
}
let context = setup(true);
assert.equal(context.requests.length, 1);
assert.equal(context.requests[0].context.options.limit, 50);
context.requests[0].context.callback({success: true, data: {items: [item('1')], nextCursor: 'cursor'}});
assert.equal(context.scope.historyState, 'ready');
assert.equal(context.scope.historyGroups.length, 1);
context.scope.historyFilters.query = 'not yet applied';
context.scope.nextHistoryPage();
assert.equal(context.requests[1].context.options.cursor, 'cursor');
assert.equal(context.requests[1].context.options.query, '');
context.requests[1].context.callback({success: true, data: {items: [item('2')], nextCursor: null}});
context.scope.showHistoryDetail(item('2'));
assert.equal(context.requests[2].name, 'getDownloadHistoryDetail');
assert.equal(context.requests[2].context.options.fileLimit,100);
context.requests[2].context.callback({success: true, data: {id:'2', status:'completed', totalFileCount:'101', files:[]}});
context.scope.nextHistoryFiles();
assert.equal(context.requests[3].context.options.fileOffset,100);
context.scope.hideHistoryDetail();
context.requests[3].context.callback({success:true,data:{id:'late',totalFileCount:'1'}});
assert.equal(context.scope.historyDetail, null);
context.scope.selectHistoryPage();
assert.equal(context.scope.historySelectionCount,1);
context.scope.deleteHistorySelected();
context.confirm();
assert.equal(context.requests[4].name,'removeDownloadHistory');
assert.equal(context.requests[4].context.ids[0],'2');
context.requests[4].context.callback({success:true,data:{removedCount:'1'}});
assert.equal(context.requests[5].name,'getDownloadHistory');
assert.equal(context.requests[5].context.options.query,'');
assert.equal(context.requests[5].context.options.cursor,undefined);
assert.equal(context.scope.historyFilters.query,'not yet applied');
context.scope.destroy();
context.requests[5].context.callback({success:true,data:{items:[item('late')]}});
assert.equal(context.scope.historyGroups.length,0);
context = setup(true);
context.requests[0].context.callback({success:true,data:{items:[item('1')]}});
context.scope.historyFilters.query = 'applied';
context.scope.historyFilters.status = 'completed';
context.scope.searchHistory();
assert.equal(context.requests[1].context.options.query,'applied');
assert.equal(context.requests[1].context.options.status,'completed');
context.requests[1].context.callback({success:true,data:{items:[item('1')]}});
context.scope.historyFilters.query = 'draft';
context.scope.historyFilters.status = 'failed';
context.scope.refreshHistory();
assert.equal(context.requests[2].context.options.query,'applied');
assert.equal(context.requests[2].context.options.status,'completed');
context.requests[2].context.callback({success:false});
context.scope.retryHistory();
assert.equal(context.requests[3].context.options.query,'applied');
context.requests[3].context.callback({success:true,data:{items:[item('1')]}});
context.scope.purgeHistory();
context.confirm();
assert.equal(context.requests[4].name,'purgeDownloadHistory');
context.requests[4].context.callback({success:true,data:{removedCount:'1'}});
assert.equal(context.requests[5].context.options.query,'applied');
assert.equal(context.requests[5].context.options.status,'completed');
assert.equal(context.scope.historyFilters.query,'draft');
assert.equal(context.scope.historyFilters.status,'failed');

context = setup(false);
assert.equal(context.requests[0].name,'getVersion');
context.requests[0].context.callback({success:true,data:{enabledFeatures:[]}});
assert.equal(context.scope.historyState,'unsupported');
context.scope.historyFilters.query = 'old backend';
context.scope.searchHistory();
assert.equal(context.scope.historyState,'unsupported');
assert.equal(context.requests.length,1);
console.log('PASS bounded history pagination, explicit filters and preserved drafts, detail paging, exact confirmation callback, stale response and old-core compatibility');
