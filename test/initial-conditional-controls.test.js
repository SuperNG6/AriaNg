'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'node_modules/angular/angular-csp.css'), 'utf8');
const head = html.split('</head>')[0];
assert(head.includes('angular/angular-csp.css'), 'ng-cloak CSS must load before the static body');
assert(/\.ng-cloak[^{}]*\{[^}]*display:\s*none\s*!important/.test(css), 'initial CSS must hide ng-cloak');

// ng-if / ng-show 只有 Angular 启动后才生效；静态首屏必须隐藏这些有条件的整组控件。
const controls = [
    ['BT filter group', 'ng-if="isNewTaskPage() || showAutomaticBtFileFilterStatus() || showBulkBtFileFilterGlobalStatus()"'],
    ['Files', 'ng-if="isTaskListPage()"'],
    ['Search', 'ng-show="!isHistoryPage()"'],
    ['Download History', 'ng-show="historyCapability === true"']
];
const openingTags = html.match(/<(?:li|div)\b[^>]*>/g);
for (const [name, condition] of controls) {
    const matches = openingTags.filter(tag => tag.includes(condition));
    assert.strictEqual(matches.length, 1, name + ' conditional control must be uniquely identified');
    const classes = (matches[0].match(/\bclass="([^"]*)"/) || [])[1] || '';
    assert(classes.split(/\s+/).includes('ng-cloak'), name + ' must not appear before Angular starts');
}

console.log('PASS static first-paint conditional toolbar/sidebar controls');
