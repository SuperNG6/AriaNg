// 把版本一致性、发布保护和归档内容当作发布契约，防止只生成文件却遗漏交付检查。
'use strict';

const assert = require('assert');
const fs = require('fs');

const workflowPath = '.github/workflows/release.yml';

assert(fs.existsSync(workflowPath), 'release workflow must exist');

const workflow = fs.readFileSync(workflowPath, 'utf8');
const frontend = fs.readFileSync('.github/workflows/frontend-check.yml', 'utf8');
const pages = fs.readFileSync('.github/workflows/pages.yml', 'utf8');
const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const packageLock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));

assert(/^\d+\.\d+\.\d+$/.test(packageJson.version));
assert.strictEqual(packageLock.version, packageJson.version);
assert.strictEqual(packageLock.packages[''].version, packageJson.version);
assert(fs.existsSync('docs/releases/' + packageJson.version + '.md'), 'release notes must exist for package version ' + packageJson.version);

[
    'workflow_dispatch:',
    "- '*.*.*'",
    'contents: write',
    'actions/checkout@v6',
    'actions/setup-node@v6',
    "node-version: '24'",
    'actions/upload-artifact@v6',
    'uses: ./.github/workflows/frontend-check.yml',
    'needs: frontend-check',
    'release_translations: true',
    'actions/download-artifact@v8',
    'name: ariang-verified-standard',
    'name: ariang-verified-bundle',
    'cd verified-standard',
    'cd verified-bundle',
    'AriaNg-${VERSION}.zip',
    'AriaNg-${VERSION}-AllInOne.zip',
    '--verify-tag',
    '--target "$GITHUB_SHA"',
    '--notes-file "$RELEASE_BODY_FILE"',
    'docs/releases/${VERSION}.md',
    'GH_TOKEN: ${{ github.token }}',
    'persist-credentials: false',
    'fetch-depth: 0',
    'if-no-files-found: error'
].forEach(function (contract) {
    assert(workflow.includes(contract), 'workflow is missing: ' + contract);
});

const installIndex = frontend.indexOf('run: npm ci');
const testIndex = frontend.indexOf('run: npm test');
const browserIndex = frontend.indexOf('run: npm run test:browser');
const frontendUploadIndex = frontend.indexOf('name: ariang-verified-standard');
const validateIndex = workflow.indexOf('- name: Validate version and release state');
const downloadIndex = workflow.indexOf('- name: Download verified standard package');
const buildIndex = workflow.indexOf('- name: Build standard archive');
const publishIndex = workflow.indexOf('- name: Publish existing tag');
const workflowDispatchIndex = workflow.indexOf('workflow_dispatch:');
const permissionsIndex = workflow.indexOf('\npermissions:');

assert(frontend.includes('pull_request:') && frontend.includes('workflow_call:'), 'PR checks and reusable publishing gate are required');
assert(frontend.includes('contents: read') && !frontend.includes('contents: write'), 'frontend gate is read-only');
assert(frontend.includes('playwright@1.62.1') && frontend.includes('if: inputs.release_translations') &&
    frontend.includes('run: npm run test:i18n-release'), 'pin browser tool and preserve full release translations');
assert(installIndex >= 0 && testIndex > installIndex, 'tests must run after npm ci');
assert(browserIndex > testIndex && frontendUploadIndex > browserIndex, 'only upload fully tested builds');
assert(workflow.indexOf('needs: frontend-check') < validateIndex && validateIndex < downloadIndex &&
    downloadIndex < buildIndex && buildIndex < publishIndex, 'publish must use verified artifacts after release validation');
assert(pages.includes('uses: ./.github/workflows/frontend-check.yml') && pages.includes('needs: frontend-check') &&
    pages.includes('name: ariang-verified-standard') && pages.includes('needs: build') &&
    !pages.includes('run: npm run build'), 'Pages can only deploy the verified standard build');
assert(workflowDispatchIndex >= 0, 'workflow_dispatch configuration block must exist');
assert(permissionsIndex > workflowDispatchIndex, 'top-level permissions must follow workflow_dispatch configuration');

const workflowDispatch = workflow.slice(workflowDispatchIndex, permissionsIndex);

assert(/\^\[0-9\]\+\\\.\[0-9\]\+\\\.\[0-9\]\+\$/.test(workflow), 'workflow must strictly validate unprefixed versions');
assert(workflow.includes('github.event_name == \'workflow_dispatch\''), 'manual and tag release paths must be distinct');
assert(workflowDispatch.includes("default: '" + packageJson.version + "'"), "manual release default must match package version");
assert(!workflow.includes('--clobber'), 'release assets must never be overwritten');
assert(!workflow.includes('--draft'), 'release must not be a draft');
assert(!workflow.includes('--prerelease'), 'release must not be a prerelease');
assert(!workflow.includes('git ls-remote --exit-code'), 'a network error must not be mistaken for a missing tag');

const validateStepEnd = downloadIndex;
const validateStep = workflow.slice(validateIndex, validateStepEnd);
const validateRun = validateStep.slice(validateStep.indexOf('run: |'));

assert(validateStep.includes('RELEASE_INPUT_VERSION: ${{ inputs.version }}'), 'manual release input must be passed through a step environment variable');
assert(validateRun.includes('VERSION="$RELEASE_INPUT_VERSION"'), 'version validation must read the manual input from the environment');
assert(validateRun.includes('"$GITHUB_EVENT_NAME"'), 'version validation must read the event name from the runner environment');
assert(!validateRun.includes('${{'), 'version validation run block must not interpolate GitHub expressions into Bash');
console.log('PASS release workflow contract');
