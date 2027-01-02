'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
// Optional tooling stays outside the application lockfile; see docs/upstream-merge.md.
let chromium;
try {
    ({chromium} = require(process.env.ARIANG_PLAYWRIGHT_MODULE || 'playwright'));
} catch (error) {
    console.error('Playwright is required. See docs/upstream-merge.md for setup and ARIANG_PLAYWRIGHT_MODULE.');
    process.exit(1);
}
const root = path.resolve(__dirname, '../..');
const mode = process.argv[2];
assert(['standard', 'bundle'].includes(mode), 'Usage: node test/browser/upstream-merge.cjs standard|bundle');
const output = path.join(root, 'test-results', 'upstream-merge');
const entries = fs.readdirSync(path.join(root, 'dist')).sort();
if (mode === 'bundle') {
    assert.deepStrictEqual(entries, ['LICENSE', 'index.html'], 'Build the All-In-One version first');
} else {
    for (const entry of ['LICENSE', 'index.html', 'css', 'js', 'fonts', 'langs']) {
        assert(entries.includes(entry), 'Standard build is missing ' + entry);
    }
}
fs.mkdirSync(output, {recursive: true});
const report = {mode, version: require(path.join(root, 'package.json')).version, cases: [], errors: [], languages: [], rpcMethods: {}};
const baseTask = {status: 'active', totalLength: '200000000', completedLength: '0', uploadLength: '0', downloadSpeed: '0', uploadSpeed: '0', connections: '0', numSeeders: '0', dir: '/mock', numPieces: '100', pieceLength: '1048576', bitfield: '', seeder: false};
const rootGid = '0000000000000001', childGid = '0000000000000002', bulkGid = '0000000000000003';
const tasks = [
    {...baseTask, gid: rootGid, followedBy: [childGid], files: [{index:'1',path:'/mock/Metadata',length:'200000000',completedLength:'0',selected:'true',uris:[]}]},
    {...baseTask, gid: childGid, following: rootGid, files: []},
    {...baseTask, gid: bulkGid, infoHash:'0123456789abcdef0123456789abcdef01234567', bittorrent:{mode:'multi',info:{name:'QA bulk download'}},files:[
        {index:'1',path:'/mock/QA/small.txt',length:'20',completedLength:'0',selected:'true',uris:[]},
        {index:'2',path:'/mock/QA/large.bin',length:'200000000',completedLength:'0',selected:'true',uris:[]}
    ]}
];
let nativeFilter = false;
const nativeBatches = [];
function rpc(method, params = []) {
    report.rpcMethods[method] = (report.rpcMethods[method] || 0) + 1;
    if(method==='system.multicall') {
        if(nativeFilter) nativeBatches.push(params[0]);
        return params[0].map(call => [rpc(call.methodName, call.params)]);
    }
    if(method==='aria2.addUri') return '0000000000000010';
    if(method==='aria2.getGlobalStat') return {downloadSpeed:'0',uploadSpeed:'0',numActive:'3',numWaiting:'0',numStopped:'0',numStoppedTotal:'0'};
    if(method==='aria2.getVersion') return {version:'1.37.0',enabledFeatures:nativeFilter?['BitTorrent','BitTorrent File Filter']:['BitTorrent']};
    if(method==='aria2.getSessionInfo') return {sessionId:'mock-session'};
    if(method==='aria2.getGlobalOption') return {dir:'/mock','max-concurrent-downloads':'5', 'bt-min-file-size':'20MB'};
    if(method==='aria2.tellActive') return tasks;
    if(method==='aria2.tellWaiting'||method==='aria2.tellStopped'||method==='aria2.getPeers') return [];
    if(method==='aria2.tellStatus') return tasks.find(task => task.gid===params[0]);
    if(method==='aria2.getOption') return {'bt-remove-unselected-file':'false','select-file':'1,2'};
    if(['aria2.changeOption','aria2.forcePause','aria2.unpause'].includes(method)) return 'OK';
    throw new Error('Unexpected mock RPC: '+method);
}
const server = http.createServer((req, res) => {
    const file = path.join(root, 'dist', decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
    const target = file.endsWith('/') ? file+'index.html' : file;
    const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.txt':'text/plain','.png':'image/png','.woff':'font/woff','.woff2':'font/woff2','.ico':'image/x-icon'};
    if (!target.startsWith(path.join(root,'dist')+path.sep) || !fs.existsSync(target)) {res.writeHead(404);res.end();return;}
    res.writeHead(200,{'Content-Type':mime[path.extname(target)]||'application/octet-stream'});fs.createReadStream(target).pipe(res);
});
let browser, activePage;
async function swipe(page, left) {
    const cdp=await page.context().newCDPSession(page);
    const from=left?320:55,to=left?55:320;
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:from,y:430}]});
    for(let i=1;i<=6;i++) await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:from+(to-from)*i/6,y:430}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await cdp.detach();
}
// 模拟旧关闭动画的定时器被繁忙浏览器延后，而不是用固定 sleep 假设动画已完成。
async function postponeHiddenDialogClose(page) {
    return page.evaluateHandle(() => {
        const close = window.swal.close;
        const timeout = window.setTimeout;
        const pending = [];
        window.swal.close = function () {
            const modal = document.querySelector('.sweet-alert');
            if (!modal || getComputedStyle(modal).display !== 'none') {
                return close.apply(this, arguments);
            }
            window.setTimeout = function (callback, delay, ...args) {
                // SweetAlert 1.x 的 fadeOut 使用 5ms 递归定时器；只延后隐藏弹窗的旧关闭操作。
                if (delay === 5 && typeof callback === 'function') {
                    pending.push(() => callback(...args));
                    return -1;
                }
                return timeout.apply(window, arguments);
            };
            try {
                return close.apply(this, arguments);
            } finally {
                window.setTimeout = timeout;
            }
        };
        return () => {
            window.swal.close = close;
            pending.forEach(run => run());
            return pending.length;
        };
    });
}
async function injector(page, fn, arg) {
    return page.evaluate(({fn,arg}) => {
        const inject=angular.element(document.body).injector();
        return new Function('inject','arg','return ('+fn+')(inject,arg);')(inject,arg);
    }, {fn:fn.toString(),arg});
}
(async()=>{
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const base='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({headless:true,executablePath:process.env.ARIANG_BROWSER_EXECUTABLE});
    for(const theme of ['light','dark']) {
        const context=await browser.newContext({viewport:{width:375,height:812},hasTouch:true,isMobile:true});
        const page=await context.newPage();
        activePage=page;
        page.on('pageerror',error=>report.errors.push(error.message));
        page.on('response',response=>{
            if(response.status()>=400) report.errors.push('HTTP '+response.status()+' '+response.url());
        });
        page.on('requestfailed',request=>{
            if(request.url().startsWith(base+'/')) report.errors.push('Asset request failed: '+request.url());
        });
        page.on('console',message=>{if(message.type()==='error' && !/Failed to load resource/.test(message.text()))report.errors.push(message.text());});
        const languageRequests=[];
        await context.route('**/*',async route=>{
            const request=route.request(), url=request.url();
            if(new URL(url).origin==='http://127.0.0.1:16800' && new URL(url).pathname==='/jsonrpc') {
                const body=request.postDataJSON();
                try {await route.fulfill({status:200,contentType:'application/json',headers:{'Access-Control-Allow-Origin':'*'},body:JSON.stringify({jsonrpc:'2.0',id:body.id,result:rpc(body.method,body.params)})});}
                catch(e){report.errors.push(e.message);await route.abort();}
            } else if(url.startsWith(base+'/')) {
                if(url.includes('/langs/'))languageRequests.push(url);
                await route.continue();
            } else {report.errors.push('Blocked external request '+url);await route.abort();}
        });
        await context.addInitScript(({theme})=>localStorage.setItem('AriaNg.Options',JSON.stringify({language:'en',theme,rpcHost:'127.0.0.1',rpcPort:'16800',protocol:'http',httpMethod:'POST',rpcInterface:'jsonrpc',showFileListInTaskListPage:true,swipeGesture:true})),{theme});
        page.setDefaultTimeout(15000);
        await context.addInitScript(()=>{
            localStorage.setItem('AriaNg.History.dir',JSON.stringify(['/legacy']));
            localStorage.setItem('AriaNg.History.dir.http|127.0.0.1|16800|jsonrpc',JSON.stringify(['/rpc-a']));
            localStorage.setItem('AriaNg.History.dir.http|other.invalid|6800|jsonrpc',JSON.stringify(['/rpc-b']));
        });
        await page.goto(base+'/#!/new');
        await page.waitForSelector('form[name="newTaskForm"]');
        await page.locator('.bt-file-filter-group .bt-file-filter-toolbar').waitFor({state:'visible'});
        await page.waitForFunction(()=>angular.element(document.body).injector().get('$rootScope').taskContext.rpcStatus==='Connected');
        const batch=await injector(page,inject=>new Promise(resolve=>{
            inject.get('aria2RpcService').addUriMulti({tasks:[
                {urls:['magnet:?xt=test'],options:{},btFileFilterCandidate:true,pauseOnAdded:false},
                {urls:['https://example.invalid/file'],options:{},pauseOnAdded:true}
            ],callback:resolve});
        }));
        assert.strictEqual(batch.hasSuccess,true);
        assert.strictEqual(batch.hasError,false);
        assert.strictEqual(batch.results.length,2);
        assert.strictEqual(batch.results[0].success,true);
        assert.strictEqual(batch.results[0].context.task.btFileFilterCandidate,true);
        const volume=await injector(page,inject=>inject.get('$filter')('readableVolume')(1048576));
        assert(volume.includes('MiB'));
        report.cases.push(theme+': HTTP multicall preserves task context; capacity uses binary units');
        const tabs=page.locator('form[name="newTaskForm"] .nav-tabs > li.active');
        assert.strictEqual((await tabs.innerText()).trim(),'Links');
        const before=report.rpcMethods['aria2.getGlobalOption']||0;
        await swipe(page,true);
        await page.waitForFunction(()=>angular.element(document.querySelector('form[name="newTaskForm"]')).scope().context.currentTab==='options');
        await page.waitForFunction(()=>angular.element(document.querySelector('form[name="newTaskForm"]')).scope().context.globalOptions!==null);
        const history=await page.locator('[data-option-key="dir"]').evaluate(element=>angular.element(element).isolateScope().history);
        assert.deepStrictEqual(history,['/rpc-a']);
        report.cases.push(theme+': path dropdown uses current RPC history');
        // 新建任务页 0ms 延迟保存会在两次按键之间回填模型；字节值不能在输入中途被改写为 1K。
        const limitInput=page.locator('[data-option-key="max-download-limit"] input').first();
        await limitInput.pressSequentially('10240',{delay:60});
        await page.waitForTimeout(100);
        assert.strictEqual(await limitInput.inputValue(),'10240');
        const savedLimit=await page.evaluate(()=>angular.element(document.querySelector('form[name="newTaskForm"]')).scope().context.options['max-download-limit']);
        assert.strictEqual(savedLimit,'10240');
        report.cases.push(theme+': typed byte option keeps its value with 0ms lazy save');
        assert.strictEqual(report.rpcMethods['aria2.getGlobalOption'],before+1);
        await page.screenshot({path:path.join(output,mode+'-'+theme+'-375-options.png'),fullPage:true});
        await swipe(page,false);
        await page.waitForFunction(()=>angular.element(document.querySelector('form[name="newTaskForm"]')).scope().context.currentTab==='links');
        await swipe(page,true);
        await page.waitForFunction(()=>angular.element(document.querySelector('form[name="newTaskForm"]')).scope().context.currentTab==='options');
        assert.strictEqual(report.rpcMethods['aria2.getGlobalOption'],before+1);
        report.cases.push(theme+': real touch swipe, options load once, 375px');
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth);
        assert.strictEqual(overflow,false,'horizontal overflow');
        // Real Angular scope lifetime: destroying the status controller scope removes its watcher.
        const lifecycle=await injector(page, inject=>{
            const root=inject.get('$rootScope'),scope=root.$new();
            const before=root.$$watchersCount;
            inject.get('$controller')('Aria2StatusController',{$scope:scope});
            root.$digest();
            const during=root.$$watchersCount;
            scope.$destroy();
            return {before,during,after:root.$$watchersCount};
        });
        assert.strictEqual(lifecycle.during,lifecycle.before+1);
        assert.strictEqual(lifecycle.after,lifecycle.before);
        report.cases.push(theme+': status watcher released on real Angular scope destruction');
        await injector(page,inject=>inject.get('$rootScope').$apply(()=>inject.get('$location').path('/downloading')));
        await page.waitForSelector('.task-name');
        await injector(page,(inject,ids)=>inject.get('$rootScope').$apply(()=>{
            const service=inject.get('ariaNgBtFileFilterService');
            service.enqueue(ids[0],{thresholdBytes:104857600,startAfterFilter:true,sourceType:'magnet'});
        }),[rootGid]);
        await page.waitForFunction(()=>document.querySelectorAll('.bt-filter-badge').length>=2);
        await page.locator('.bt-file-filter-group .bt-file-filter-status:not(.bulk-bt-file-filter-global-status)').waitFor({state:'visible'});
        const threshold=page.locator('.bulk-bt-filter-controls input:visible');
        await threshold.fill('55');
        await injector(page,(inject,gid)=>inject.get('$rootScope').$apply(()=>inject.get('ariaNgBtFileFilterService').enqueueBulk([gid],104857600)),bulkGid);
        assert.strictEqual(await threshold.count(),1);
        assert.strictEqual(await threshold.isDisabled(),true);
        assert.strictEqual(await threshold.inputValue(),'100');
        await page.waitForFunction(()=>document.querySelectorAll('.bt-filter-badge').length===3);
        await injector(page,inject=>inject.get('$rootScope').$apply(()=>inject.get('$location').path('/status')));
        await page.locator('.bt-file-filter-group .bulk-bt-file-filter-global-status').waitFor({state:'visible'});
        await injector(page,inject=>inject.get('$rootScope').$apply(()=>inject.get('$location').path('/downloading')));
        await page.waitForFunction(()=>document.querySelectorAll('.bt-filter-badge').length===3);
        await page.screenshot({path:path.join(output,mode+'-'+theme+'-375-badges.png'),fullPage:true});
        await injector(page,inject=>inject.get('$rootScope').$apply(()=>{
            inject.get('ariaNgBtFileFilterService').stop();
            inject.get('$rootScope').$broadcast('bt-file-filter.stopped');
        }));
        await page.waitForFunction(()=>document.querySelectorAll('.bt-filter-badge').length===0);
        assert.strictEqual(await threshold.count(),1);
        assert.strictEqual(await threshold.isEnabled(),true);
        assert.strictEqual(await threshold.inputValue(),'55');
        report.cases.push(theme+': legacy threshold snapshot is read-only, stop restores the saved value and clears badges');
        await injector(page,inject=>inject.get('$rootScope').$apply(()=>inject.get('$location').path('/new')));
        await page.waitForSelector('form[name="newTaskForm"]');
        if(mode==='bundle') await context.setOffline(true);
        for(const language of ['zh_Hans','fr_FR','en']) {
            await injector(page,(inject,language)=>new Promise((resolve,reject)=>{
                inject.get('$rootScope').$apply(()=>inject.get('$translate').use(language).then(resolve,reject));
            }),language);
            const label=(await page.locator('form[name="newTaskForm"] .nav-tabs > li:nth-child(2) a').innerText()).trim();
            assert.strictEqual(label,language==='zh_Hans'?'选项':'Options');
            const translated=await injector(page,inject=>inject.get('$translate').instant('Download Now'));
            assert(translated && (language==='en'||translated!=='Download Now'));
            report.languages.push({theme,language,label,downloadNow:translated,offline:mode==='bundle'});
        }
        if(mode==='bundle') assert.strictEqual(languageRequests.length,0,'bundle fetched external language files');
        else {assert(languageRequests.some(url=>url.includes('zh_Hans.txt')));assert(languageRequests.some(url=>url.includes('fr_FR.txt')));}
        // 模拟将同一地址升级到支持原生过滤的核心，清空本测试生成的旧队列后重载。
        if(mode==='bundle') await context.setOffline(false);
        await page.evaluate(()=>localStorage.clear());
        nativeFilter=true;
        nativeBatches.length=0;
        // 重载后的首次全局状态刷新会独立探测一次历史能力，另计 BT 操作的探测。
        const priorProbes=report.rpcMethods['aria2.getVersion']+1;
        await page.reload();
        await page.locator('.bt-filter-hint').getByText(/20MB/).waitFor();
        assert.strictEqual(report.rpcMethods['aria2.getVersion'],priorProbes+1,'new task hint');
        await page.screenshot({path:path.join(output,mode+'-'+theme+'-375-default.png'),fullPage:true});
        await page.check('.bt-file-filter-toggle input');
        await page.locator('.bt-filter-hint').getByText(/close this page/).waitFor();
        await page.fill('.bt-file-filter-size','10');
        await page.fill('textarea[name="urls"]','https://example.invalid/sample.torrent?token=1\nhttps://example.invalid/plain');
        const postponedClose=await postponeHiddenDialogClose(page);
        await page.click('form[name="newTaskForm"] button[type="submit"]');
        await page.waitForSelector('.bulk-bt-filter-controls button:enabled');
        assert.strictEqual(report.rpcMethods['aria2.getVersion'],priorProbes+2,'filtered submission');
        assert.strictEqual(nativeBatches.length,1);
        const [remote,ordinary]=nativeBatches[0];
        assert.strictEqual(remote.params[1]['bt-min-file-size'],'10MB');
        assert.strictEqual(remote.params[1]['pause-metadata'],'false');
        assert.strictEqual(ordinary.params[1]['bt-min-file-size'],undefined);
        assert.deepStrictEqual(await injector(page,inject=>inject.get('ariaNgBtFileFilterService').getJobs()),[]);
        await page.click('.bulk-bt-filter-controls button');
        // 快速响应时 ng-leave 残留只持续几帧，不能只检查动画结束后的 DOM。
        const thresholdCounts=await page.locator('.bulk-bt-filter-controls').evaluateHandle(toolbar=>{
            const counts=new Set();
            const record=()=>counts.add(Array.from(toolbar.querySelectorAll('input')).filter(input=>input.checkVisibility()).length);
            const observer=new MutationObserver(record);
            observer.observe(toolbar,{childList:true,subtree:true,attributes:true});
            record();
            return ()=>{ observer.disconnect(); record(); return [...counts]; };
        });
        await page.locator('.sweet-alert.visible button.confirm').waitFor();
        const postponed=await postponedClose.evaluate(flush=>flush());
        await postponedClose.dispose();
        report.cases.push(theme+': released '+postponed+' delayed hidden-dialog close timers');
        assert.strictEqual(await page.locator('.sweet-alert.visible button.confirm').isVisible(),true,
            'a stale close from the prior route must not hide the new bulk confirmation');
        assert.strictEqual(report.rpcMethods['aria2.getVersion'],priorProbes+3,'bulk preview');
        await page.click('.sweet-alert.visible button.confirm');
        await page.locator('.bulk-bt-filter-state').getByText(/1 accepted/).waitFor();
        assert.deepStrictEqual(await thresholdCounts.evaluate(read=>read()),[1],'visible threshold counts during native filtering');
        await thresholdCounts.dispose();
        assert.strictEqual(await threshold.count(),1);
        assert.strictEqual(await threshold.inputValue(),'10');
        assert.strictEqual(await threshold.isEnabled(),true);
        assert.strictEqual(report.rpcMethods['aria2.getVersion'],priorProbes+4,'recheck after bulk confirmation');
        assert.strictEqual(nativeBatches.length,2);
        assert.deepStrictEqual(nativeBatches[1],[{methodName:'aria2.changeOption',params:[bulkGid,{'bt-min-file-size':'10MB'}]}]);
        assert.strictEqual(await page.locator('.bt-filter-badge').count(),0);
        assert.strictEqual(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
        // 上面的计数覆盖切换全程；截图等到确认框和加载遮罩消失，避免挡住结果。
        await page.locator('.sweet-alert:visible, .sweet-overlay:visible, .cg-busy:visible').first().waitFor({state:'hidden'});
        await page.screenshot({path:path.join(output,mode+'-'+theme+'-375-accepted.png'),fullPage:true});
        report.cases.push(theme+': native default hint, mixed submission, one accepted bulk RPC, no browser jobs');
        // 正例：已显示的弹窗切路由必须真正关闭；隐藏时不恢复旧的焦点。
        await page.locator('a[ng-href="#!/new"]').focus();
        await injector(page,inject=>inject.get('$rootScope').$apply(()=>
            inject.get('ariaNgCommonService').confirm('Confirm Clear','Cancel','warning')));
        await page.locator('.sweet-alert.visible button.confirm').waitFor({state:'visible'});
        await injector(page,inject=>inject.get('$rootScope').$apply(()=>inject.get('$location').path('/new')));
        await page.locator('.sweet-alert').waitFor({state:'hidden'});
        await page.waitForSelector('form[name="newTaskForm"]');
        const urls=page.locator('textarea[name="urls"]');
        await urls.focus();
        await injector(page,inject=>inject.get('$rootScope').$apply(()=>inject.get('ariaNgCommonService').closeAllDialogs()));
        assert.strictEqual(await urls.evaluate(input=>document.activeElement===input),true,'hidden dialog close must keep current focus');
        // 尚未添加 visible（500ms）也属于已打开，不能漏关。
        const openingClosed=await injector(page,inject=>{
            const root=inject.get('$rootScope'), common=inject.get('ariaNgCommonService');
            root.$apply(()=>common.confirm('Confirm Clear','Cancel','warning'));
            const modal=document.querySelector('.sweet-alert');
            const opening=modal.classList.contains('showSweetAlert')&&!modal.classList.contains('visible');
            root.$apply(()=>inject.get('$location').path('/downloading'));
            return opening;
        });
        assert.strictEqual(openingClosed,true,'test must close while dialog is opening, before visible is added');
        await page.locator('.sweet-alert').waitFor({state:'hidden'});
        assert.strictEqual(await page.locator('.sweet-alert.showSweetAlert').count(),0,'opening dialog must really close on route change');
        report.cases.push(theme+': open/opening dialog closes on route change; hidden dialog preserves focus');
        nativeFilter=false;
        await context.close();
    }
    assert.deepStrictEqual(report.errors,[]);
    // CI 的部署和发布直接消费两次实际通过浏览器测试的构建，不重新打包源码。
    if (process.env.ARIANG_VERIFIED_BUILD_DIR) {
        const verified = path.resolve(process.env.ARIANG_VERIFIED_BUILD_DIR);
        const target = path.join(verified, mode);
        assert(!fs.existsSync(target), 'verified build directory must be new: ' + target);
        fs.mkdirSync(verified, {recursive: true});
        fs.cpSync(path.join(root, 'dist'), target, {recursive: true, errorOnExist: true, force: false});
    }
    console.log(JSON.stringify(report,null,2));
})().catch(async error => {
    report.errors.push(error.stack);
    if(activePage&&!activePage.isClosed()) {
        try {
            report.failurePage=await activePage.evaluate(()=>{
                const modal=document.querySelector('.sweet-alert'), button=modal&&modal.querySelector('button.confirm');
                return {route:location.hash,modal:modal?{classes:modal.className,display:getComputedStyle(modal).display,
                    opacity:getComputedStyle(modal).opacity,title:modal.querySelector('h2').textContent,
                    confirmVisible:!!(button&&button.getClientRects().length)}:null};
            });
            await activePage.screenshot({path:path.join(output,mode+'-failure.png'),fullPage:true,timeout:5000});
        } catch(diagnosticError) {
            report.diagnosticError=diagnosticError.message;
        }
    }
    console.error(error.stack);
    process.exitCode = 1;
}).finally(async () => {
    fs.writeFileSync(path.join(output, mode + '-report.json'), JSON.stringify(report, null, 2) + '\n');
    if (browser) {
        await browser.close();
    }
    server.close();
});
