// Keep the real controller, task/RPC services and persisted filter queue in one chain.
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..');
const noop = () => {};
const nativeVersion = {version: '1.37.0', enabledFeatures: ['BitTorrent', 'BitTorrent File Filter']};
const legacyVersion = {version: '1.37.0', enabledFeatures: ['BitTorrent', 'BitTorrent File Filter Beta']};
const plain = (value) => JSON.parse(JSON.stringify(value));

function createSubmission(options = {}) {
    const definitions = {};
    const values = {};
    const requests = [];
    const storage = {};
    const paths = [];
    const probes = [];
    const globalRequests = [];
    const errors = [];
    const module = {
        constant(name, value) { values[name] = value; return module; },
        factory(name, value) { definitions[name] = value; return module; },
        controller(name, value) { definitions[name] = value; return module; }
    };
    const context = vm.createContext({angular: {
        module: () => module, copy: plain, extend: Object.assign,
        isDefined: (value) => value !== undefined, isUndefined: (value) => value === undefined, isArray: Array.isArray,
        isString: (value) => typeof value === 'string'
    }});
    for (const file of ['config/constants.js', 'config/aria2RpcConstants.js',
        'services/aria2RpcService.js', 'services/aria2TaskService.js', 'services/aria2SettingService.js',
        'services/ariaNgBtFileFilterService.js', 'controllers/new.js']) {
        vm.runInContext(fs.readFileSync(path.join(root, 'src/scripts', file), 'utf8'), context, {filename: file});
    }
    let intent = {enabled: options.enabled !== false, thresholdBytes: 104857600};
    const scope = {getBtFileFilterIntent: () => intent, newTaskForm: {$valid: true}};
    const transport = {on: noop, request(request) {
        if (request.requestBody.method === 'aria2.getGlobalOption') {
            globalRequests.push(request);
            if (!options.deferGlobal) {
                request.successCallback('global', options.globalOptions || {});
            }
        } else if (request.requestBody.method === 'aria2.getVersion') {
            probes.push(request);
            if (!options.deferProbe) {
                request.successCallback('version', options.native ? nativeVersion : legacyVersion);
            }
        } else {
            requests.push(request);
        }
        return Promise.resolve();
    }};
    Object.assign(values, {
        '$scope': scope, '$rootScope': {swipeActions: {}},
        '$location': {search: () => ({}), path: (value) => { if (value) { paths.push(value); } return '/new'; }},
        '$q': {all: (items) => Promise.all(items)}, '$timeout': noop, '$interval': noop,
        bittorrentPeeridService: {}, aria2AllOptions: {}, aria2Errors: {},
        ariaNgLogService: {info: noop, error: noop, warn: noop, debug: noop},
        ariaNgCommonService: {generateUniqueId: () => 'batch', showError: (error) => errors.push(error),
            parseUrlsFromOriginInput: (value) => value.split('\n')},
        ariaNgSettingService: {
            getCurrentRpcIdentity: () => 'http|test.invalid|6800|jsonrpc',
            isCurrentRpcUseWebSocket: () => false, getCurrentRpcSecret: () => 'test-secret',
            getCurrentRpcDisplayName: () => 'test',
            getAfterCreatingNewTask: () => options.afterCreating || 'task-list'
        },
        aria2GlobalAvailableOptions: {}, aria2QuickSettingsAvailableOptions: {}, aria2TaskAvailableOptions: {taskOptions: []},
        ariaNgStorageService: {get: (key) => storage[key], set: (key, value) => { storage[key] = plain(value); return true; }},
        ariaNgKeyboardService: {}, ariaNgFileService: {}, ariaNgNotificationService: {},
        ariaNgLocalizationService: {}, aria2WebSocketRpcService: {}, aria2HttpRpcService: transport
    });
    function get(name) {
        if (Object.prototype.hasOwnProperty.call(values, name)) { return values[name]; }
        assert(definitions[name], 'missing integration dependency: ' + name);
        const definition = definitions[name];
        values[name] = definition[definition.length - 1](...definition.slice(0, -1).map(get));
        return values[name];
    }
    get('NewTaskController');
    scope.context.urls = options.urls || [
        'magnet:?xt=urn:btih:' + 'a'.repeat(40),
        'https://example.invalid/file.iso',
        'magnet:?xt=urn:btih:' + 'b'.repeat(40),
        'https://example.invalid/data.torrent'
    ].join('\n');
    return {scope, requests, probes, globalRequests, errors, paths, storage,
        filter: get('ariaNgBtFileFilterService'),
        replaceIntent: (value) => { intent = value; },
        persistedJobs: () => storage[values.ariaNgConstants.btFileFilterQueueStorageKey]
    };
}

const tests = [];
const test = (name, run) => tests.push({name, run});

test('mixed multicall submission persists only successful metadata tasks with the original intent', () => {
    for (const downloadLater of [false, true]) {
        const submission = createSubmission();
        submission.scope.startDownload(downloadLater);
        assert.strictEqual(submission.requests.length, 1);
        const request = submission.requests[0];
        assert.strictEqual(request.requestBody.method, 'system.multicall');
        const calls = request.requestBody.params[0];
        assert.strictEqual(calls.length, 4);
        assert.strictEqual(calls[0].params[0], 'token:test-secret');
        assert.strictEqual(calls[0].params[2]['pause-metadata'], 'true');
        assert.strictEqual(calls[0].params[2].pause, 'false');
        assert.strictEqual(calls[1].params[2].pause, downloadLater ? 'true' : undefined);
        // Form edits before the HTTP reply must not alter the submitted filtering intent.
        submission.replaceIntent({enabled: false, thresholdBytes: 1});
        request.successCallback('batch', [{code: 1, message: 'failed'}, ['ordinary-gid'], ['magnet-gid'], ['torrent-gid']]);
        const jobs = plain(submission.filter.getJobs());
        assert.deepStrictEqual(jobs.map((job) => ({gid: job.rootGid, source: job.sourceType,
            threshold: job.thresholdBytes, start: job.startAfterFilter})), [
            {gid: 'magnet-gid', source: 'magnet', threshold: 104857600, start: !downloadLater},
            {gid: 'torrent-gid', source: 'remote-torrent', threshold: 104857600, start: !downloadLater}
        ]);
        assert.deepStrictEqual(submission.persistedJobs(), jobs);
        assert.strictEqual(jobs[0].rpcIdentity, 'http|test.invalid|6800|jsonrpc');
        assert.strictEqual(jobs[0].stage, 'waiting-metadata');
        assert.deepStrictEqual(submission.paths, [downloadLater ? '/waiting' : '/downloading']);
    }
});

test('native mixed batches retain click-time intent even with a pending page probe', () => {
    for (const downloadLater of [false, true]) {
        const submission = createSubmission({deferProbe: true, urls: [
            'magnet:?xt=urn:btih:' + 'a'.repeat(40), 'https://test.invalid/plain?name=data.torrent',
            'https://test.invalid/data.TORRENT?query#fragment', 'ftp://test.invalid/archive.torrent'
        ].join('\n')});
        submission.scope.context.options = {dir: '/before', 'bt-remove-unselected-file': 'false'};
        submission.scope.startDownload(downloadLater);
        submission.scope.startDownload(!downloadLater);
        assert.strictEqual(submission.probes.length, 1);
        assert.strictEqual(submission.requests.length, 0);
        submission.replaceIntent({enabled: false, thresholdBytes: 1});
        submission.scope.context.urls = 'https://test.invalid/replacement';
        submission.scope.context.options.dir = '/after';
        submission.probes[0].successCallback('version', nativeVersion);
        const request = submission.requests[0];
        const calls = request.requestBody.params[0];
        assert.strictEqual(calls.length, 4);
        for (const [i, call] of calls.entries()) {
            const expected = {dir: '/before', 'bt-remove-unselected-file': 'false'};
            if (i % 2 === 0) {
                Object.assign(expected, {pause: 'false', 'pause-metadata': String(downloadLater), 'bt-min-file-size': '100MB'});
            } else if (downloadLater) {
                expected.pause = 'true';
            }
            assert.deepStrictEqual(plain(call.params[2]), expected);
        }
        request.successCallback('batch', [['root'], ['url'], ['remote'], ['ftp']]);
        assert.deepStrictEqual(submission.persistedJobs(), []);
        assert.strictEqual(submission.requests.length, 1);
        assert.deepStrictEqual(submission.paths, [downloadLater ? '/waiting' : '/downloading']);
    }
});

test('native addTorrent honors explicit indexes, cleanup and pause without a browser job', () => {
    for (const downloadLater of [false, true]) {
        const submission = createSubmission({native: true, globalOptions: {'bt-min-file-size': '20MB'}});
        submission.scope.context.taskType = 'torrent';
        submission.scope.context.options = {'select-file': '2', 'bt-remove-unselected-file-immediately': 'false'};
        submission.scope.context.uploadFile = {base64Content: 'dA=='};
        submission.scope.startDownload(downloadLater);
        const request = submission.requests[0];
        const expected = {...submission.scope.context.options, 'bt-min-file-size': '100MB'};
        if (downloadLater) { expected.pause = 'true'; }
        assert.strictEqual(request.requestBody.method, 'aria2.addTorrent');
        assert.deepStrictEqual(plain(request.requestBody.params), ['token:test-secret', 'dA==', [], expected]);
        request.successCallback('torrent', 'gid');
        assert.deepStrictEqual(submission.persistedJobs(), []);
        assert.strictEqual(submission.requests.length, 1);
    }
});

test('failed or malformed probes block only filtered BT requests and allow retry', () => {
    for (const malformed of [null, [], 'invalid', {}, {enabledFeatures: 'BitTorrent File Filter'}, {enabledFeatures: [null]}, false]) {
        const submission = createSubmission({deferProbe: true});
        submission.scope.startDownload(false);
        if (malformed === false) {
            submission.probes[0].errorCallback('version', {message: 'offline'});
        } else {
            submission.probes[0].successCallback('version', malformed);
        }
        assert.deepStrictEqual(submission.errors, ['format.bt-file-filter.probe-failed']);
        assert.strictEqual(submission.requests.length, 0);
        assert.deepStrictEqual(submission.persistedJobs(), []);
        submission.scope.startDownload(false);
        submission.probes[1].successCallback('version', legacyVersion);
        assert.strictEqual(submission.requests[0].requestBody.params[0][0].params[2]['pause-metadata'], 'true');
    }
    const plainUrl = createSubmission({deferProbe: true, urls: 'https://test.invalid/file.iso'});
    plainUrl.scope.startDownload(false);
    assert.strictEqual(plainUrl.requests.length, 1);
    const metalink = createSubmission({deferProbe: true});
    metalink.scope.context.taskType = 'metalink';
    metalink.scope.context.uploadFile = {base64Content: 'dA=='};
    metalink.scope.startDownload(true);
    assert.strictEqual(metalink.requests[0].requestBody.method, 'aria2.addMetalink');
    assert.deepStrictEqual(plain(metalink.requests[0].requestBody.params[2]), {pause: 'true'});
});

test('a successful probe retry restores the native default hint after a failed add', () => {
    for (const defaults of ['loaded', 'pending', 'unread']) {
        const globalOptions = {'bt-min-file-size': '20MB'};
        const submission = createSubmission({deferProbe: true, deferGlobal: defaults !== 'loaded', globalOptions,
            urls: 'https://test.invalid/data.torrent'});
        submission.probes[0].errorCallback('version', {message: 'offline'});
        if (defaults !== 'unread') {
            submission.scope.changeTab('options');
            submission.scope.changeTab('links');
        }
        submission.scope.startDownload(false);
        submission.probes[1].successCallback('version', nativeVersion);
        submission.requests[0].successCallback('batch', [{code: 1, message: 'failed'}]);
        assert.deepStrictEqual(submission.paths, []);
        assert.deepStrictEqual(plain(submission.scope.context.btFilterSupport), {native: true});
        assert.strictEqual(submission.globalRequests.length, 1);
        if (defaults !== 'loaded') {
            submission.globalRequests[0].successCallback('global', globalOptions);
        }
        assert.strictEqual(submission.scope.context.globalOptions['bt-min-file-size'], '20MB');
    }
});

test('successful batch with filtering disabled creates no filter jobs', () => {
    const submission = createSubmission({enabled: false, native: true, globalOptions: {'bt-min-file-size': '20MB'}});
    submission.scope.startDownload(false);
    assert.strictEqual(submission.scope.context.globalOptions['bt-min-file-size'], '20MB');
    assert.strictEqual(submission.probes.length, 1);
    for (const call of submission.requests[0].requestBody.params[0]) {
        assert.deepStrictEqual(plain(call.params[2]), {});
    }
    submission.requests[0].successCallback('batch', [['one'], ['two'], ['three'], ['four']]);
    assert.deepStrictEqual(plain(submission.filter.getJobs()), []);
    assert.deepStrictEqual(submission.persistedJobs(), []);
    assert.deepStrictEqual(submission.paths, ['/downloading']);
});

test('all-fault and transport failures create no jobs and leave the form open', () => {
    for (const transportFailure of [false, true]) {
        const submission = createSubmission();
        submission.scope.startDownload(false);
        const fault = {code: 1, message: 'failed'};
        if (transportFailure) {
            submission.requests[0].errorCallback('batch', fault);
        } else {
            submission.requests[0].successCallback('batch', [fault, fault, fault, fault]);
        }
        assert.deepStrictEqual(plain(submission.filter.getJobs()), []);
        assert.deepStrictEqual(submission.persistedJobs(), []);
        assert.deepStrictEqual(submission.paths, []);
    }
});

// 清空链接页的下载路径表示使用 aria2 全局目录；空 dir 会被 aria2 接受并下载到其工作目录。
test('a blank download path is omitted from every submission and the exported command', () => {
    for (const blank of ['', '   ']) {
        const links = createSubmission({enabled: false, urls: 'https://example.invalid/file.iso'});
        links.scope.context.options.dir = blank;
        links.scope.startDownload(false);
        const linkCall = links.requests[0].requestBody.params[0][0];
        assert.strictEqual(linkCall.methodName, 'aria2.addUri');
        assert.strictEqual('dir' in linkCall.params[2], false);

        const torrent = createSubmission();
        torrent.scope.context.options.dir = blank;
        torrent.scope.context.taskType = 'torrent';
        torrent.scope.context.uploadFile = {base64Content: 'dA=='};
        torrent.scope.startDownload(false);
        assert.strictEqual(torrent.requests[0].requestBody.method, 'aria2.addTorrent');
        assert.strictEqual(JSON.stringify(torrent.requests[0].requestBody.params).indexOf('"dir"'), -1);

        const exported = createSubmission({enabled: false, urls: 'https://example.invalid/file.iso'});
        exported.scope.context.options.dir = blank;
        exported.scope.showExportCommandAPIModal();
        assert.strictEqual('dir' in exported.scope.context.exportCommandApiOptions.data[0].options, false);
        // 只清理提交副本，输入框仍保留用户当前内容。
        assert.strictEqual(exported.scope.context.options.dir, blank);
    }

    const kept = createSubmission({enabled: false, urls: 'https://example.invalid/file.iso'});
    kept.scope.context.options.dir = '/data/downloads';
    kept.scope.startDownload(false);
    assert.strictEqual(kept.requests[0].requestBody.params[0][0].params[2].dir, '/data/downloads');
});

// 批量结果包含失败项；“创建后打开详情”必须跳到第一个成功创建的任务。
test('task-detail redirect uses the first successful task of a partially failed batch', () => {
    const submission = createSubmission({enabled: false, afterCreating: 'task-detail',
        urls: 'https://example.invalid/bad.iso\nhttps://example.invalid/good.iso'});
    submission.scope.startDownload(false);
    submission.requests[0].successCallback('batch', [{code: 1, message: 'failed'}, ['good-gid']]);
    assert.deepStrictEqual(submission.paths, ['/task/detail/good-gid']);
});

const activeTask = (gid) => ({
    gid, status: 'active', infoHash: '1'.repeat(40), bittorrent: {info: {name: gid}},
    files: [{index: '1', length: '20', selected: 'true'}, {index: '2', length: '104857600', selected: 'true'}]
});

test('native bulk sends one multicall for the current intersection and counts only accepted requests', () => {
    const submission = createSubmission({native: true});
    const service = submission.filter;
    service.enqueue('owned', {thresholdBytes: 104857600, sourceType: 'magnet', startAfterFilter: true});
    const snapshot = JSON.stringify(submission.storage);
    const current = [activeTask('new'), activeTask('second'), activeTask('first'),
        {...activeTask('child'), following: 'owned'}, {...activeTask('paused'), status: 'paused'},
        {...activeTask('seeder'), seeder: 'true'}, {...activeTask('verify'), verifiedLength: '1'}];
    const confirmed = ['first', 'second', 'child', 'paused', 'seeder', 'verify', 'removed'];
    assert(service.enqueueBulk(confirmed, 104857600, true, current));
    assert(!service.enqueueBulk(confirmed, 104857600, true, current));
    const request = submission.requests[0];
    assert.strictEqual(request.requestBody.method, 'system.multicall');
    assert.deepStrictEqual(plain(request.requestBody.params[0]), ['first', 'second'].map(gid => ({
        methodName: 'aria2.changeOption', params: ['token:test-secret', gid, {'bt-min-file-size': '100MB'}]
    })));
    request.successCallback('batch', [['OK'], {code: 1, message: 'gone'}]);
    const status = service.getBulkStatus();
    assert.strictEqual(status.type, 'complete');
    assert.strictEqual(status.accepted, 1);
    assert.strictEqual(status.filtered, 0);
    assert.strictEqual(status.skipped, 5);
    assert.strictEqual(status.failed, 1);
    assert.strictEqual(submission.requests.length, 1);
    assert.strictEqual(JSON.stringify(submission.storage), snapshot);
});

test('a lost native response never replays or falls back to the legacy queue', () => {
    const submission = createSubmission({native: true});
    const snapshot = JSON.stringify(submission.storage);
    submission.filter.enqueueBulk(['one'], 1048576, true, [activeTask('one')]);
    const request = submission.requests[0];
    assert.strictEqual(request.requestBody.params[0][0].params[2]['bt-min-file-size'], '1MB');
    request.errorCallback('batch', {message: 'offline'});
    const status = submission.filter.getBulkStatus();
    assert.strictEqual(status.accepted, 0);
    assert.strictEqual(status.failed, 1);
    assert.strictEqual(submission.requests.length, 1);
    assert.strictEqual(JSON.stringify(submission.storage), snapshot);
});

let failed = 0;
for (const {name, run} of tests) {
    try { run(); console.log('PASS ' + name); }
    catch (error) { failed++; console.error('FAIL ' + name); console.error(error.stack); }
}
process.exitCode = failed ? 1 : 0;
console.log(tests.length + ' integration tests, ' + failed + ' failed');
