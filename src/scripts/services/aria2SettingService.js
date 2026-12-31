(function () {
    'use strict';

    angular.module('ariaNg').factory('aria2SettingService', ['ariaNgConstants', 'aria2AllOptions', 'aria2GlobalAvailableOptions', 'aria2QuickSettingsAvailableOptions', 'aria2TaskAvailableOptions', 'aria2RpcService', 'ariaNgLogService', 'ariaNgStorageService', function (ariaNgConstants, aria2AllOptions, aria2GlobalAvailableOptions, aria2QuickSettingsAvailableOptions, aria2TaskAvailableOptions, aria2RpcService, ariaNgLogService, ariaNgStorageService) {
        // RPC 地址在页面加载时固定，切换连接会重载页面。成功探测仅在本连接内复用。
        var btFilterSupport = null;
        var btFilterCallbacks = [];

        var processStatResult = function (stat) {
            if (!stat) {
                return stat;
            }

            var activeCount = parseInt(stat.numActive);
            var waitingCount = parseInt(stat.numWaiting);
            var totalRunningCount = activeCount + waitingCount;

            stat.totalRunningCount = totalRunningCount;

            return stat;
        };

        // scope 用于隔离不同 RPC 的下载路径；省略时继续访问旧历史键，兼容已有设置调用。
        var getSettingHistoryKey = function (key, scope) {
            var storageKey = ariaNgConstants.settingHistoryKeyPrefix + '.' + key;

            if (scope) {
                storageKey += '.' + scope;
            }

            return storageKey;
        };

        // 两个选项必须一起提交，避免关闭即时清理后意外启用完成时删除。
        var cleanupOptions = function (mode) {
            return {
                'bt-remove-unselected-file': mode === 'on-completion' ? 'true' : 'false',
                'bt-remove-unselected-file-immediately': mode === 'immediate' ? 'true' : 'false'
            };
        };

        return {
            cleanupOptions: cleanupOptions,
            isOptionKeyValid: function (key) {
                var option = aria2AllOptions[key];

                return !!option;
            },
            isOptionKeyRequired: function (key) {
                var option = aria2AllOptions[key];

                return option && option.required;
            },
            getAvailableGlobalOptionsKeys: function (type) {
                if (type === 'basic') {
                    return aria2GlobalAvailableOptions.basicOptions;
                } else if (type === 'http-ftp-sftp') {
                    return aria2GlobalAvailableOptions.httpFtpSFtpOptions;
                } else if (type === 'http') {
                    return aria2GlobalAvailableOptions.httpOptions;
                } else if (type === 'ftp-sftp') {
                    return aria2GlobalAvailableOptions.ftpSFtpOptions;
                } else if (type === 'bt') {
                    return aria2GlobalAvailableOptions.btOptions;
                } else if (type === 'metalink') {
                    return aria2GlobalAvailableOptions.metalinkOptions;
                } else if (type === 'rpc') {
                    return aria2GlobalAvailableOptions.rpcOptions;
                } else if (type === 'advanced') {
                    return aria2GlobalAvailableOptions.advancedOptions;
                } else {
                    return false;
                }
            },
            getAria2QuickSettingsAvailableOptions: function (type) {
                if (type === 'globalSpeedLimit') {
                    return aria2QuickSettingsAvailableOptions.globalSpeedLimitOptions;
                } else {
                    return false;
                }
            },
            getAvailableTaskOptionKeys: function (status, isBittorrent) {
                var allOptions = aria2TaskAvailableOptions.taskOptions;
                var availableOptions = [];

                for (var i = 0; i < allOptions.length; i++) {
                    var option = allOptions[i];
                    var optionKey = {
                        key: option.key,
                        category: option.category
                    };

                    if (option.canShow && option.canShow.indexOf(status) < 0) {
                        continue;
                    }

                    if (option.category === 'http' && isBittorrent) {
                        continue;
                    } else if (option.category === 'bittorrent' && !isBittorrent) {
                        continue;
                    }

                    if (option.canUpdate && option.canUpdate.indexOf(status) < 0) {
                        optionKey.readonly = true;
                    }

                    availableOptions.push(optionKey);
                }

                return availableOptions;
            },
            getNewTaskOptionKeys: function () {
                var allOptions = aria2TaskAvailableOptions.taskOptions;
                var availableOptions = [];

                for (var i = 0; i < allOptions.length; i++) {
                    var option = allOptions[i];
                    var optionKey = {
                        key: option.key,
                        category: option.category,
                        showHistory: option.showHistory
                    };

                    if (option.canShow && option.canShow.indexOf('new') < 0) {
                        continue;
                    }

                    if (option.canUpdate && option.canUpdate.indexOf('new') < 0) {
                        optionKey.readonly = true;
                    }

                    availableOptions.push(optionKey);
                }

                return availableOptions;
            },
            getSpecifiedOptions: function (keys, extendSettings) {
                var values = (extendSettings && extendSettings.values) || {};
                var task = extendSettings && extendSettings.task;
                var creating = extendSettings && extendSettings.creating;
                // 分支与上游可返回相同的版本号，按当前连接实际回传的选项判断。
                var immediate = values['bt-remove-unselected-file-immediately'];
                var enhanced = angular.isDefined(immediate) || angular.isDefined(values['retry-on-403']);
                var options = [];

                if (!keys) {
                    return options;
                }

                for (var i = 0; i < keys.length; i++) {
                    var key = keys[i];
                    var readonly = false;
                    var category = null;
                    var showHistory = false;

                    if (angular.isObject(key)) {
                        var optionKey = key;

                        key = optionKey.key;
                        readonly = !!optionKey.readonly;
                        category = optionKey.category;
                        showHistory = !!optionKey.showHistory;
                    }

                    // 已创建的任务不能热切换即时清理，启用时旧开关也不会生效。
                    var cleanup = key === 'bt-remove-unselected-file' && angular.isDefined(immediate);
                    if (cleanup && task && immediate === 'true') {
                        key = 'bt-remove-unselected-file-immediately';
                        readonly = true;
                    }

                    var option = aria2AllOptions[key];

                    if (!option || (option.capability && !angular.isDefined(values[option.capability]))) {
                        continue;
                    }

                    option = angular.extend({
                        key: key,
                        nameKey: 'options.' + key + '.name',
                        descriptionKey: 'options.' + key + '.description'
                    }, option);

                    if (cleanup && !task) {
                        option.key = 'bt-cleanup-mode';
                        option.nameKey = 'options.bt-cleanup-mode.name';
                        option.descriptionKey = 'options.bt-cleanup-mode.description';
                        option.type = 'option';
                        option.options = ['keep-files', 'on-completion', 'immediate'];
                        option.defaultValue = 'keep-files';
                    } else if (enhanced && key === 'max-connection-per-server') {
                        option.max = 2147483647;
                    } else if (enhanced && (key === 'piece-length' || key === 'min-split-size')) {
                        option.pattern = '^[1-9]\\d*[KkMm]?$';
                        option.minBytes = 1024;
                        option.maxBytes = 1073741824;
                    } else if (key.indexOf('bt-tracker-proxy') === 0 && !creating) {
                        readonly = true;
                    }

                    if (category) {
                        option.category = category;
                    }

                    if (option.type === 'boolean') {
                        option.options = ['true', 'false'];
                    }

                    if (readonly) {
                        option.readonly = true;
                    }

                    if (showHistory) {
                        option.showHistory = true;
                    }

                    if (extendSettings && extendSettings.disableRequired) {
                        option.required = false;
                    }

                    if (option.options) {
                        var availableOptions = [];

                        for (var j = 0; j < option.options.length; j++) {
                            availableOptions.push({
                                name: 'option.' + option.options[j],
                                value: option.options[j]
                            });
                        }

                        option.options = availableOptions;
                    }

                    options.push(option);
                }

                return options;
            },
            // 优先读取当前连接的历史；该连接还没有历史时，只读回退到升级前的全局历史，不再向全局历史写入。
            getScopedSettingHistory: function (key, scope) {
                var history = this.getSettingHistory(key, scope);

                return history.length ? history : this.getSettingHistory(key);
            },
            getSettingHistory: function (key, scope) {
                if (!this.isOptionKeyValid(key)) {
                    return [];
                }

                var storageKey = getSettingHistoryKey(key, scope);
                var history = ariaNgStorageService.get(storageKey) || [];
                var newHistory = [];

                for (var i = 0; i < Math.min(history.length, ariaNgConstants.historyMaxStoreCount); i++) {
                    newHistory.push(history[i]);
                }

                return newHistory;
            },
            addSettingHistory: function (key, value, scope) {
                if (!this.isOptionKeyValid(key)) {
                    return [];
                }

                var storageKey = getSettingHistoryKey(key, scope);
                var history = ariaNgStorageService.get(storageKey) || [];
                var newHistory = [];
                newHistory.push(value);

                for (var i = 0; i < Math.min(history.length, ariaNgConstants.historyMaxStoreCount - 1); i++) {
                    if (history[i] !== value) {
                        newHistory.push(history[i]);
                    }
                }

                ariaNgStorageService.set(storageKey, newHistory);

                return newHistory;
            },
            clearSettingsHistorys: function () {
                var keys = ariaNgStorageService.keys(ariaNgConstants.settingHistoryKeyPrefix + '.');

                for (var i = 0; i < keys.length; i++) {
                    ariaNgStorageService.remove(keys[i]);
                }
            },
            getGlobalOption: function (callback, silent) {
                return aria2RpcService.getGlobalOption({
                    silent: !!silent,
                    callback: function (response) {
                        var values = response.data;
                        if (response.success && values && angular.isDefined(values['bt-remove-unselected-file-immediately'])) {
                            values['bt-cleanup-mode'] = values['bt-remove-unselected-file-immediately'] === 'true' ?
                                'immediate' : (values['bt-remove-unselected-file'] === 'true' ? 'on-completion' : 'keep-files');
                        }
                        callback(response);
                    }
                });
            },
            // 只认当前 RPC 的精确能力标识。版本号和全局阈值都不能证明核心支持原生过滤。
            getBtFileFilterSupport: function (callback) {
                if (btFilterSupport) {
                    callback(btFilterSupport);
                    return;
                }
                // 新建页刚打开时用户就可能提交，复用在途请求；失败不缓存，允许下次重试。
                btFilterCallbacks.push(callback);
                if (btFilterCallbacks.length > 1) {
                    return;
                }
                return this.getAria2Status(function (response) {
                    var features = response.data && response.data.enabledFeatures;
                    if (response.success && Array.isArray(features) && features.every(function (feature) {
                        return typeof feature === 'string';
                    })) {
                        btFilterSupport = {native: features.indexOf('BitTorrent File Filter') >= 0};
                    }
                    btFilterCallbacks.splice(0).forEach(function (notify) {
                        notify(btFilterSupport);
                    });
                }, true);
            },
            setGlobalOption: function (key, value, callback, silent) {
                var data = {};
                if (key === 'bt-cleanup-mode') {
                    data = cleanupOptions(value);
                } else {
                    data[key] = value;
                }

                return aria2RpcService.changeGlobalOption({
                    options: data,
                    silent: !!silent,
                    callback: callback
                });
            },
            getAria2Status: function (callback, silent) {
                return aria2RpcService.getVersion({
                    silent: !!silent,
                    callback: callback
                });
            },
            getGlobalStat: function (callback, silent) {
                return aria2RpcService.getGlobalStat({
                    silent: !!silent,
                    callback: function (response) {
                        if (!callback) {
                            ariaNgLogService.warn('[aria2SettingService.getGlobalStat] callback is null');
                            return;
                        }

                        var stat = processStatResult(response);
                        callback(stat);
                    }
                });
            },
            canReconnect: function () {
                return aria2RpcService.canReconnect();
            },
            reconnect: function () {
                return aria2RpcService.reconnect({});
            },
            saveSession: function (callback, silent) {
                return aria2RpcService.saveSession({
                    silent: !!silent,
                    callback: callback
                });
            },
            shutdown: function (callback, silent) {
                return aria2RpcService.shutdown({
                    silent: !!silent,
                    callback: callback
                });
            }
        };
    }]);
}());
