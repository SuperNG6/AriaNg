'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const {chromium} = require(process.env.ARIANG_PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const mode = process.argv[2];
assert(['standard', 'bundle'].includes(mode), 'Usage: node test/browser/startup-cloak.cjs standard|bundle');
const dist = path.resolve(process.env.ARIANG_STARTUP_TEST_DIST || path.join(root, 'dist'));
const output = path.join(root, 'test-results', 'startup-cloak');
fs.mkdirSync(output, {recursive: true});

const selectors = {
    bt: '.bt-file-filter-group',
    files: 'li[ng-if="isTaskListPage()"]',
    history: 'li[data-href-match="/history"]',
    search: '.navbar-searchbar'
};
let startGate;
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    const target = path.resolve(dist, '.' + pathname);
    if (!target.startsWith(dist + path.sep) || !fs.existsSync(target)) {
        res.writeHead(404); res.end(); return;
    }
    const mime = {'.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
        '.txt': 'text/plain', '.png': 'image/png', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ico': 'image/x-icon'};
    res.writeHead(200, {'Content-Type': mime[path.extname(target)] || 'application/octet-stream'});
    if (mode === 'bundle' && url.searchParams.has('startup-cloak')) {
        // 单文件版没有独立 JS 请求：只传真实构建中前面的 HTML/CSS，暂缓第一个内联 script。
        const html = fs.readFileSync(target, 'utf8');
        const split = html.indexOf('<script', html.indexOf('<body'));
        assert(split > 0, 'missing inline script after the static body');
        res.write(html.slice(0, split));
        startGate.then(() => res.end(html.slice(split)));
    } else {
        fs.createReadStream(target).pipe(res);
    }
});

function rpc(method, params = [], history = false) {
    if (method === 'system.multicall') return params[0].map(call => [rpc(call.methodName, call.params, history)]);
    if (method === 'aria2.getVersion') return {version: '1.37.0', enabledFeatures: history ? ['BitTorrent', 'Download History'] : ['BitTorrent']};
    if (method === 'aria2.getGlobalStat') return {downloadSpeed: '0', uploadSpeed: '0',
        numActive: '0', numWaiting: '0', numStopped: '0', numStoppedTotal: '0'};
    if (method === 'aria2.getSessionInfo') return {sessionId: 'mock-session'};
    if (method === 'aria2.getGlobalOption') return {dir: '/mock', 'bt-min-file-size': '0'};
    if (['aria2.tellActive', 'aria2.tellWaiting', 'aria2.tellStopped', 'aria2.getServers', 'aria2.getPeers'].includes(method)) return [];
    throw new Error('Unexpected mock RPC: ' + method);
}

async function visibility(page) {
    return page.evaluate(selectors => {
        const out = {initialized: !!window.angular};
        for (const [key, selector] of Object.entries(selectors)) {
            const element = document.querySelector(selector);
            if (!element) {
                out[key] = {present: false, visible: false};
                continue;
            }
            const css = getComputedStyle(element), rect = element.getBoundingClientRect();
            out[key] = {present: true, display: css.display,
                visible: css.display !== 'none' && css.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
                onScreen: css.display !== 'none' && css.visibility !== 'hidden' && rect.width > 0 && rect.height > 0 &&
                    rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight,
                width: rect.width, height: rect.height};
        }
        return out;
    }, selectors);
}

const cases = [
    {name: 'mobile-downloading', route: '/downloading', mobile: true, theme: 'dark', reload: true, expected: [false, true, false, false]},
    {name: 'desktop-status', route: '/status', mobile: false, theme: 'light', expected: [false, false, false, true]},
    {name: 'desktop-history', route: '/history', mobile: false, theme: 'dark', expected: [false, false, false, false]},
    {name: 'mobile-new', route: '/new', mobile: true, theme: 'light', expected: [true, false, false, false]},
    {name: 'desktop-history-supported', route: '/downloading', mobile: false, theme: 'light', history: true, expected: [false, true, true, true]}
];

let browser;
const report = {mode, cases: []};
(async () => {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const base = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({headless: true, executablePath: process.env.ARIANG_BROWSER_EXECUTABLE});
    for (const c of cases) {
        const context = await browser.newContext({
            viewport: c.mobile ? {width: 375, height: 812} : {width: 1440, height: 900},
            hasTouch: c.mobile, isMobile: c.mobile
        });
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await context.addInitScript(theme => localStorage.setItem('AriaNg.Options', JSON.stringify({
            language: 'en', theme, rpcHost: '127.0.0.1', rpcPort: '16800',
            protocol: 'http', httpMethod: 'POST', rpcInterface: 'jsonrpc'
        })), c.theme);
        await context.route('**/*', async route => {
            const request = route.request(), url = new URL(request.url());
            if (url.origin === base) {
                // 标准版脚本请求延迟至首屏断言完成，样式、字体等仍正常加载。
                if (mode === 'standard' && request.resourceType() === 'script') await startGate;
                return route.continue();
            }
            if (url.origin === 'http://127.0.0.1:16800' && url.pathname === '/jsonrpc') {
                const body = request.postDataJSON();
                try {
                    return route.fulfill({status: 200, headers: {'Access-Control-Allow-Origin': '*'},
                        contentType: 'application/json', body: JSON.stringify({jsonrpc: '2.0', id: body.id,
                            result: rpc(body.method, body.params, !!c.history)})});
                } catch (error) { errors.push(error.message); return route.abort(); }
            }
            errors.push('Blocked external request ' + url);
            return route.abort();
        });
        try {
            for (const phase of c.reload ? ['navigation', 'reload'] : ['navigation']) {
                let unblock;
                startGate = new Promise(resolve => { unblock = resolve; });
                try {
                    if (phase === 'reload') {
                        // 真实刷新同一页面，重新延迟 JS，排除仅首次导航通过的假回归。
                        await page.reload({waitUntil: 'commit'});
                    } else {
                        await page.goto(base + '/?startup-cloak=1#!' + c.route, {waitUntil: 'commit'});
                    }
                    await page.waitForFunction(() => !window.angular && document.querySelector('.bt-file-filter-group') &&
                        Array.from(document.querySelectorAll('link[rel=stylesheet]')).every(link => link.sheet));
                    const before = await visibility(page);
                    const name = mode + '-' + c.name + '-' + phase;
                    await page.screenshot({path: path.join(output, name + '-before.png')});
                    report.cases.push({case: c.name, phase, theme: c.theme, before});
                    assert.strictEqual(before.initialized, false, 'must sample before Angular starts');
                    for (const key of Object.keys(selectors)) {
                        assert(before[key].present && before[key].display === 'none' && !before[key].visible,
                            name + ' flashed conditional control: ' + key);
                    }
                    unblock();
                    await page.waitForFunction(() => window.angular && angular.element(document.body).injector() &&
                        angular.element(document.body).injector().get('$rootScope').taskContext.rpcStatus === 'Connected');
                    await page.waitForFunction(() => {
                        const view = document.querySelector('#content-body [ng-view]');
                        return view && view.children.length > 0;
                    });
                    await page.waitForFunction(history => angular.element(document.querySelector('.wrapper')).scope().historyCapability === history, !!c.history);
                    await page.waitForFunction(theme => document.body.classList.contains('theme-dark') === (theme === 'dark'), c.theme);
                    const after = await visibility(page);
                    report.cases[report.cases.length - 1].after = after;
                    for (const [i, key] of Object.keys(selectors).entries()) {
                        assert.strictEqual(after[key].visible, c.expected[i], name + ' wrong post-init control: ' + key);
                        if (c.expected[i]) {
                            assert(after[key].onScreen, name + ' expected control outside viewport: ' + key);
                        }
                    }
                    await page.screenshot({path: path.join(output, name + '-after.png')});
                    assert.deepStrictEqual(errors, []);
                } finally {
                    unblock();
                }
            }
        } finally {
            await context.close();
        }
    }
    console.log('PASS ' + mode + ': 6 delayed first-paint, reload and initialized route/capability cases');
})().catch(error => {
    report.error = error.stack;
    console.error(error.stack);
    process.exitCode = 1;
}).finally(async () => {
    fs.writeFileSync(path.join(output, mode + '-report.json'), JSON.stringify(report, null, 2) + '\n');
    if (browser) await browser.close();
    server.close();
});
