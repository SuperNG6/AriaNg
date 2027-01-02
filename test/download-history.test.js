'use strict';

const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

const sessionA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const sessionB = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const mismatch = {success:false, data:{message:'Download history session changed; refresh the list'}};

function setup(capability) {
    let controller;
    const scope = {
        historyCapability: capability,
        $on: function (name, callback) { scope.destroy = callback; },
        $watch: function (name, callback) { scope.changeCapability = (value) => {const previous = scope.historyCapability; scope.historyCapability = value; callback(value, previous);}; return () => {}; }
    };
    const requests = [];
    const rpc = {};
    ['getVersion', 'getDownloadHistory', 'getDownloadHistoryDetail', 'removeDownloadHistory', 'purgeDownloadHistory'].forEach(function (name) {
        rpc[name] = function (context) { requests.push({name, context}); };
    });
    let confirmation;
    const notices = [];
    vm.runInNewContext(fs.readFileSync('src/scripts/controllers/history.js','utf8'), {
        angular: {
            module: () => ({controller: (name, definition) => { controller = definition[definition.length - 1]; }}),
            copy: (value) => JSON.parse(JSON.stringify(value)), isArray: Array.isArray
        },
        Date, Number, Object, String
    });
    controller(scope, () => () => 'formatted date', rpc, {
        // Actual AriaNg confirm invokes a callback with NO arguments on confirmation.
        confirm: (title, text, type, callback) => { confirmation = callback; },
        showError: (message) => notices.push(message)
    });
    return {scope, requests, notices, confirm: () => confirmation()};
}
function item(id) {
    return {id, endedAtMs: '1798774320000', status: 'completed'};
}
for (const [fields, expected] of [
    [{completionReason:'movedAfterPause', incompleteManualMove:'true'}, 'History Incomplete Manual Move'],
    [{completionReason:'movedAfterPause', incompleteManualMove:'false'}, 'Completed'],
    [{completionReason:'movedAfterPause'}, 'Completed'],
    [{completedBytes:'7', selectedBytes:'10'}, 'Completed'],
    [{status:'failed'}, 'History Failed'],
    [{status:'removed'}, 'Removed']
]) {
    const test = setup(true);
    const record = Object.assign(item('10'), fields);
    test.requests[0].context.callback({success:true,data:{sessionId:sessionA,items:[record]}});
    const row = test.scope.historyGroups[0].items[0];
    assert.equal(row.statusView.label, expected);
    assert.equal(row.status, fields.status || 'completed');
    test.scope.showHistoryDetail(row);
    test.requests[1].context.callback({success:true,data:Object.assign(item('10'), fields, {files:[], totalFileCount:'0'})});
    assert.equal(test.scope.historyDetail.statusView.label, expected);
}
let context = setup(true);
assert.equal(context.requests.length, 1);
assert.equal(context.requests[0].context.options.limit, 50);
context.requests[0].context.callback({success: true, data: {sessionId:sessionA,items: [item('1')], nextCursor: 'cursor'}});
assert.equal(context.scope.historyState, 'ready');
assert.equal(context.scope.historyGroups.length, 1);
context.scope.historyFilters.query = 'not yet applied';
context.scope.nextHistoryPage();
assert.equal(context.requests[1].context.options.cursor, 'cursor');
assert.equal(context.requests[1].context.options.sessionId,sessionA);
assert.equal(context.requests[1].context.options.query, '');
context.requests[1].context.callback({success: true, data: {sessionId:sessionA,items: [item('2')], nextCursor: null}});
context.scope.showHistoryDetail(context.scope.historyGroups[0].items[0]);
assert.equal(context.requests[2].name, 'getDownloadHistoryDetail');
assert.equal(context.requests[2].context.options.fileLimit,100);
assert.equal(context.requests[2].context.options.sessionId,sessionA);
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
assert.equal(context.requests[4].context.sessionId,sessionA);
context.requests[4].context.callback({success:true,data:{removedCount:'1'}});
assert.equal(context.requests[5].name,'getDownloadHistory');
assert.equal(context.requests[5].context.options.query,'');
assert.equal(context.requests[5].context.options.cursor,undefined);
assert.equal(context.requests[5].context.options.sessionId,undefined);
assert.equal(context.scope.historyFilters.query,'not yet applied');
context.scope.destroy();
context.requests[5].context.callback({success:true,data:{sessionId:sessionA,items:[item('late')]}});
assert.equal(context.scope.historyGroups.length,0);
context = setup(true);
context.requests[0].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')]}});
context.scope.historyFilters.query = 'applied';
context.scope.historyFilters.status = 'completed';
context.scope.searchHistory();
assert.equal(context.requests[1].context.options.query,'applied');
assert.equal(context.requests[1].context.options.status,'completed');
context.requests[1].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')]}});
context.scope.historyFilters.query = 'draft';
context.scope.historyFilters.status = 'failed';
context.scope.refreshHistory();
assert.equal(context.requests[2].context.options.query,'applied');
assert.equal(context.requests[2].context.options.status,'completed');
context.requests[2].context.callback({success:false});
context.scope.retryHistory();
assert.equal(context.requests[3].context.options.query,'applied');
context.requests[3].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')]}});
context.scope.purgeHistory();
context.confirm();
assert.equal(context.requests[4].name,'purgeDownloadHistory');
assert.equal(context.requests[4].context.sessionId,sessionA);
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

// Codex audit: the confirmation belongs to the displayed result, not whichever
// database gets selected by a later refresh on the same RPC address.
context = setup(true);
context.requests[0].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')]}});
context.scope.deleteHistoryItem(context.scope.historyGroups[0].items[0]);
context.confirm();
assert.equal(context.requests[1].name, 'removeDownloadHistory');
assert.equal(context.requests[1].context.sessionId, sessionA);

context.requests[1].context.callback(mismatch);
assert.equal(context.scope.historyState,'error');
assert.equal(context.scope.historyFailure,'History Session Changed');
assert.equal(context.scope.historyGroups.length,0);
context.scope.purgeHistory();
context.scope.deleteHistorySelected();
assert.equal(context.requests.length,2); // never replay any write, even manually until fresh list
context.scope.retryHistory();
assert.equal(context.requests[2].context.options.sessionId,undefined);
context.requests[2].context.callback({success:true,data:{sessionId:sessionB,items:[item('1')]}});
context.scope.deleteHistoryItem(context.scope.historyGroups[0].items[0]);
context.confirm();
assert.equal(context.requests[3].context.sessionId,sessionB);

for (const operation of ['deleteHistorySelected','purgeHistory']) {
    context = setup(true);
    context.requests[0].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')]}});
    context.scope.selectHistoryPage();
    context.scope[operation]();
    context.confirm();
    assert.equal(context.requests[1].context.sessionId,sessionA);
    context.requests[1].context.callback(mismatch);
    assert.equal(context.scope.historyState,'error');
    assert.equal(context.scope.historySelectionCount,0);
    assert.equal(context.requests.length,2);
}

// Confirmation created on A remains bound to A, even after B with the same ID
// returns a fresh list. A previous/next page stays bound to A as well.
for (const operation of ['deleteHistoryItem','deleteHistorySelected','purgeHistory']) {
    context = setup(true);
    context.requests[0].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')]}});
    const oldItem = context.scope.historyGroups[0].items[0];
    context.scope.selectHistoryPage();
    context.scope[operation](oldItem);
    context.scope.refreshHistory();
    context.requests[1].context.callback({success:true,data:{sessionId:sessionB,items:[item('1')]}});
    context.confirm();
    assert.equal(context.requests.length,2);
    assert.equal(context.notices[0],'History Session Changed');
    context.scope.showHistoryDetail(oldItem);
    context.scope.deleteHistoryItem(oldItem);
    assert.equal(context.requests.length,2);
}
context = setup(true);
context.requests[0].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')],nextCursor:'next'}});
context.scope.nextHistoryPage();
assert.equal(context.requests[1].context.options.sessionId,sessionA);
context.requests[1].context.callback({success:true,data:{sessionId:sessionB,items:[item('1')]}});
assert.equal(context.scope.historyState,'error');
assert.equal(context.scope.historyFailure,'History Session Changed');

context = setup(true);
context.requests[0].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')],nextCursor:'next'}});
context.scope.nextHistoryPage();
context.requests[1].context.callback({success:true,data:{sessionId:sessionA,items:[item('2')]}});
context.scope.previousHistoryPage();
assert.equal(context.requests[2].context.options.sessionId,sessionA);
assert.equal(context.requests[2].context.options.cursor,undefined);
context.requests[2].context.callback(mismatch);
assert.equal(context.scope.historyState,'error');

context = setup(true);
context.requests[0].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')]}});
context.scope.showHistoryDetail(context.scope.historyGroups[0].items[0]);
context.requests[1].context.callback(mismatch);
assert.equal(context.scope.historyState,'error');
assert.equal(context.scope.historyDetailOpen,false);

// Old prerelease core advertises the feature, but returns no guard token.
context = setup(true);
context.requests[0].context.callback({success:true,data:{items:[item('1')]}});
assert.equal(context.scope.historyState,'unsupported');
assert.equal(context.scope.historyFailure,'History Guard Unsupported');
assert.equal(context.scope.historyGroups.length,0);
context.scope.purgeHistory();
context.scope.deleteHistorySelected();
assert.equal(context.requests.length,1);

// Capability expiry clears visible old rows and invalidates in-flight responses.
context = setup(true);
context.requests[0].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')]}});
context.scope.purgeHistory();
context.scope.changeCapability(false);
assert.equal(context.scope.historyState,'unsupported');
context.confirm();
assert.equal(context.requests.length,1);
context.scope.retryHistory();
context.scope.retryHistory(); // coalesce user retry while busy
assert.equal(context.requests.length,2);
context.requests[1].context.callback({success:true,data:{enabledFeatures:['Download History']}});
assert.equal(context.requests[2].name,'getDownloadHistory');
assert.equal(context.requests[2].context.options.sessionId,undefined);
context.scope.changeCapability(null);
context.requests[2].context.callback({success:true,data:{sessionId:sessionA,items:[item('1')]}});
assert.equal(context.scope.historyGroups.length,0);

console.log('PASS guarded history snapshot, stale confirmation and retry fencing, both pagination directions, detail, bulk/purge, old prerelease core and capability changes');

// Use the real RPC service with both transport choices. A versioned wire method
// must not exist on the unguarded prerelease core; no fallback to the old name
// or separate session preflight is allowed.
for (const websocket of [false,true]) {
    let factory;
    let calls = [];
    const transport = {on: () => {}, request: (req) => {calls.push(req.requestBody);}};
    const unused = {on: () => {throw new Error('wrong transport');}, request: () => {throw new Error('wrong transport');}};
    vm.runInNewContext(fs.readFileSync('src/scripts/services/aria2RpcService.js','utf8'), {
        angular: {
            module: () => ({factory: (name, definition) => {factory = definition[definition.length - 1];}}),
            isDefined: value => value !== undefined, isArray: Array.isArray
        }
    });
    const rpc = factory({path: () => '/history'}, {}, {
        rpcSystemServiceName: 'system', rpcServiceName: 'aria2',
        rpcTokenPrefix: 'token:', rpcServiceVersion: '2.0'
    }, {}, {}, {generateUniqueId: () => 'unique'}, {}, {
        isCurrentRpcUseWebSocket: () => websocket, getCurrentRpcSecret: () => 'local-fixture'
    }, websocket ? unused : transport, websocket ? transport : unused);
    rpc.getDownloadHistory({options:{cursor:'next',sessionId:sessionA}});
    rpc.getDownloadHistoryDetail({id:'1',options:{fileOffset:100,sessionId:sessionA}});
    rpc.removeDownloadHistory({ids:['1','2'],sessionId:sessionA});
    rpc.purgeDownloadHistory({sessionId:sessionA});
    assert.deepStrictEqual(JSON.parse(JSON.stringify(calls.map(c => [c.method,c.params]))),[
        ['aria2.getDownloadHistory',['token:local-fixture',{cursor:'next',sessionId:sessionA}]],
        ['aria2.getDownloadHistoryDetailV2',['token:local-fixture','1',{fileOffset:100,sessionId:sessionA}]],
        ['aria2.removeDownloadHistoryV2',['token:local-fixture',['1','2'],sessionA]],
        ['aria2.purgeDownloadHistoryV2',['token:local-fixture',sessionA]]
    ]);
}
console.log('PASS HTTP and WS guarded wire methods; exact auth, token and arguments; no legacy fallback');
