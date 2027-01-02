(function () {
    'use strict';

    angular.module('ariaNg').controller('DownloadHistoryController',
        ['$scope', '$filter', 'aria2RpcService', 'ariaNgCommonService',
            function ($scope, $filter, aria2RpcService, ariaNgCommonService) {
                var pageSize = 50;
                var filePageSize = 100;
                var generation = 0;
                var detailGeneration = 0;
                var listCursors = [null];
                var currentPage = 0;
                var nextCursor = null;
                var appliedFilters = {};
                var detailOffset = 0;
                var destroyed = false;
                // 每一页数据只属于返回它的 aria2 实例，不从较新的探测结果推断实例。
                var sessionId = null;
                var sessionChangedMessage = 'Download history session changed; refresh the list';

                $scope.historyFilters = {query: '', status: '', protocol: '', from: null, to: null};
                $scope.historyGroups = [];
                $scope.historySelected = {};
                $scope.historyState = 'loading';
                $scope.historyBusy = false;
                $scope.historyFailure = 'History Load Failed';
                $scope.historyDetail = null;
                $scope.historyDetailOpen = false;
                $scope.historyDetailBusy = false;
                $scope.historyDetailError = false;
                $scope.historyPage = 1;
                $scope.historyHasNext = false;
                $scope.historyHasPrevious = false;

                var localDay = function (date) {
                    return date.getFullYear() + '-' + (date.getMonth() + 1) + '-' + date.getDate();
                };

                // 归档状态仍是 completed，单独展示移动时的真实下载状态。
                var statusView = function (item) {
                    if (item.status === 'completed') {
                        if (item.completionReason === 'movedAfterPause' && item.incompleteManualMove === 'true') {
                            return {key: 'incomplete', icon: 'fa-exclamation-triangle', label: 'History Incomplete Manual Move'};
                        }
                        return {key: 'completed', icon: 'fa-check-circle', label: 'Completed'};
                    }
                    return item.status === 'removed' ?
                        {key: 'removed', icon: 'fa-minus-circle', label: 'Removed'} :
                        {key: 'failed', icon: 'fa-exclamation-circle', label: 'History Failed'};
                };

                var groupItems = function (items) {
                    var now = new Date();
                    var yesterday = new Date(now.getTime());
                    yesterday.setDate(yesterday.getDate() - 1);
                    var groups = [];
                    items.forEach(function (item) {
                        var date = new Date(Number(item.endedAtMs));
                        var day = localDay(date);
                        var group = groups[groups.length - 1];
                        if (!group || group.key !== day) {
                            group = {key: day, label: day === localDay(now) ? 'History Today' :
                                (day === localDay(yesterday) ? 'History Yesterday' : null),
                            date: $filter('date')(date, 'yyyy-MM-dd'), items: []};
                            groups.push(group);
                        }
                        item.time = $filter('date')(date, 'HH:mm');
                        item.statusView = statusView(item);
                        group.items.push(item);
                    });
                    return groups;
                };

                var captureFilters = function () {
                    var input = $scope.historyFilters;
                    var result = {limit: pageSize, query: input.query || '', status: input.status || '', protocol: input.protocol || ''};
                    if (input.from) {
                        result.fromMs = String(input.from.getTime());
                    }
                    if (input.to) {
                        var last = new Date(input.to.getTime());
                        last.setDate(last.getDate() + 1);
                        result.toMs = String(last.getTime());
                    }
                    return result;
                };

                var filters = function () {
                    var result = angular.copy(appliedFilters);
                    if (listCursors[currentPage]) {
                        result.cursor = listCursors[currentPage];
                    }
                    return result;
                };

                var hideDetail = function () {
                    detailGeneration++;
                    $scope.historyDetail = null;
                    $scope.historyDetailOpen = false;
                    $scope.historyDetailBusy = false;
                    $scope.historyDetailError = false;
                };

                var clearSnapshot = function () {
                    sessionId = null;
                    $scope.historyGroups = [];
                    $scope.historySelected = {};
                    $scope.historySelectionCount = 0;
                    nextCursor = null;
                    $scope.historyHasNext = false;
                    $scope.historyHasPrevious = false;
                    hideDetail();
                };

                var failSnapshot = function (message, state) {
                    generation++;
                    clearSnapshot();
                    $scope.historyBusy = false;
                    $scope.historyFailure = message;
                    $scope.historyState = state || 'error';
                };

                var isSessionChanged = function (response) {
                    return response.data && response.data.message === sessionChangedMessage;
                };

                var hasSnapshot = function () {
                    return sessionId && !$scope.historyBusy &&
                        ($scope.historyState === 'ready' || $scope.historyState === 'empty');
                };

                var loadPage = function (expectedSessionId) {
                    var request = ++generation;
                    var options = filters();
                    if (expectedSessionId) {
                        options.sessionId = expectedSessionId;
                    }
                    $scope.historyBusy = true;
                    $scope.historyState = 'loading';
                    clearSnapshot();
                    return aria2RpcService.getDownloadHistory({
                        options: options,
                        silent: true,
                        callback: function (response) {
                            if (destroyed || request !== generation) {
                                return;
                            }
                            $scope.historyBusy = false;
                            if (!response.success || !response.data || !angular.isArray(response.data.items)) {
                                failSnapshot(isSessionChanged(response) ? 'History Session Changed' : 'History Load Failed');
                                return;
                            }
                            if (typeof response.data.sessionId !== 'string' || !response.data.sessionId) {
                                failSnapshot('History Guard Unsupported', 'unsupported');
                                return;
                            }
                            if (expectedSessionId && response.data.sessionId !== expectedSessionId) {
                                failSnapshot('History Session Changed');
                                return;
                            }
                            sessionId = response.data.sessionId;
                            $scope.historyGroups = groupItems(response.data.items);
                            nextCursor = response.data.nextCursor || null;
                            $scope.historyHasNext = !!nextCursor;
                            $scope.historyHasPrevious = currentPage > 0;
                            $scope.historyPage = currentPage + 1;
                            $scope.historyState = response.data.items.length ? 'ready' : 'empty';
                        }
                    });
                };

                // 只有提交搜索才应用表单草稿；刷新或删除后仍按已应用条件回到第一页。
                var reloadHistory = function () {
                    listCursors = [null];
                    currentPage = 0;
                    loadPage();
                };

                $scope.searchHistory = function () {
                    if ($scope.historyState === 'unsupported' || $scope.historyState === 'loading') {
                        return;
                    }
                    appliedFilters = captureFilters();
                    reloadHistory();
                };
                $scope.refreshHistory = reloadHistory;

                $scope.nextHistoryPage = function () {
                    if (hasSnapshot() && nextCursor) {
                        listCursors = listCursors.slice(0, currentPage + 1);
                        listCursors.push(nextCursor);
                        currentPage++;
                        loadPage(sessionId);
                    }
                };

                $scope.previousHistoryPage = function () {
                    if (hasSnapshot() && currentPage > 0) {
                        currentPage--;
                        loadPage(sessionId);
                    }
                };

                $scope.updateHistorySelection = function () {
                    $scope.historySelectionCount = Object.keys($scope.historySelected).filter(function (id) {
                        return $scope.historySelected[id];
                    }).length;
                };

                $scope.selectHistoryPage = function () {
                    $scope.historyGroups.forEach(function (group) {
                        group.items.forEach(function (item) { $scope.historySelected[item.id] = true; });
                    });
                    $scope.updateHistorySelection();
                };

                $scope.clearHistorySelection = function () {
                    $scope.historySelected = {};
                    $scope.historySelectionCount = 0;
                };

                var loadDetail = function (id, offset) {
                    if (!hasSnapshot()) {
                        return;
                    }
                    var request = ++detailGeneration;
                    $scope.historyDetailBusy = true;
                    $scope.historyDetailError = false;
                    return aria2RpcService.getDownloadHistoryDetail({
                        id: id,
                        options: {fileOffset: offset, fileLimit: filePageSize, sessionId: sessionId},
                        silent: true,
                        callback: function (response) {
                            if (destroyed || request !== detailGeneration) {
                                return;
                            }
                            $scope.historyDetailBusy = false;
                            if (!response.success || !response.data) {
                                if (isSessionChanged(response)) {
                                    failSnapshot('History Session Changed');
                                    return;
                                }
                                $scope.historyDetail = null;
                                $scope.historyDetailError = true;
                                return;
                            }
                            detailOffset = offset;
                            $scope.historyDetail = response.data;
                            $scope.historyDetailHasNext = offset + filePageSize < Number(response.data.totalFileCount);
                            $scope.historyDetailHasPrevious = offset > 0;
                            $scope.historyDetail.statusView = statusView(response.data);
                        }
                    });
                };

                var containsItem = function (item) {
                    return $scope.historyGroups.some(function (group) {
                        return group.items.indexOf(item) !== -1;
                    });
                };

                $scope.showHistoryDetail = function (item) {
                    if (!hasSnapshot() || !containsItem(item)) {
                        return;
                    }
                    hideDetail();
                    $scope.historyDetailOpen = true;
                    loadDetail(item.id, 0);
                };
                $scope.hideHistoryDetail = hideDetail;

                $scope.nextHistoryFiles = function () {
                    if ($scope.historyDetail && !$scope.historyDetailBusy && $scope.historyDetailHasNext) {
                        loadDetail($scope.historyDetail.id, detailOffset + filePageSize);
                    }
                };
                $scope.previousHistoryFiles = function () {
                    if ($scope.historyDetail && !$scope.historyDetailBusy && $scope.historyDetailHasPrevious) {
                        loadDetail($scope.historyDetail.id, detailOffset - filePageSize);
                    }
                };

                var remove = function (ids, purge) {
                    if (!hasSnapshot() || (!purge && !ids.length)) {
                        return;
                    }
                    // 弹窗可能跨越刷新、翻页或连接变化。确认时仍使用旧快照的令牌，
                    // 即使另一实例有相同记录 ID，核心也会拒绝，绝不重试写操作。
                    var confirmedSessionId = sessionId;
                    var confirmedGeneration = generation;
                    ariaNgCommonService.confirm('Confirm', purge ? 'History Confirm Clear' : 'History Confirm Delete',
                        'warning', function () {
                            if (destroyed) {
                                return;
                            }
                            if (!hasSnapshot() || confirmedGeneration !== generation || confirmedSessionId !== sessionId) {
                                ariaNgCommonService.showError('History Session Changed');
                                return;
                            }
                            $scope.historyBusy = true;
                            var request = ++generation;
                            hideDetail();
                            var context = {ids: ids, sessionId: confirmedSessionId, silent: true, callback: function (response) {
                                if (destroyed || request !== generation) {
                                    return;
                                }
                                $scope.historyBusy = false;
                                if (!response.success) {
                                    failSnapshot(isSessionChanged(response) ? 'History Session Changed' : 'History Load Failed');
                                    return;
                                }
                                reloadHistory();
                            }};
                            if (purge) {
                                aria2RpcService.purgeDownloadHistory(context);
                            } else {
                                aria2RpcService.removeDownloadHistory(context);
                            }
                        });
                };

                $scope.deleteHistoryItem = function (item) {
                    if (containsItem(item)) {
                        remove([item.id], false);
                    }
                };
                $scope.deleteHistorySelected = function () {
                    remove(Object.keys($scope.historySelected).filter(function (id) {
                        return $scope.historySelected[id];
                    }), false);
                };
                $scope.purgeHistory = function () { remove([], true); };

                $scope.retryHistory = function () {
                    if ($scope.historyBusy) {
                        return;
                    }
                    if ($scope.historyCapability === true) {
                        reloadHistory();
                        return;
                    }
                    var request = ++generation;
                    clearSnapshot();
                    $scope.historyBusy = true;
                    $scope.historyState = 'loading';
                    aria2RpcService.getVersion({silent: true, callback: function (response) {
                        if (destroyed || request !== generation) {
                            return;
                        }
                        $scope.historyBusy = false;
                        var features = response.data && response.data.enabledFeatures;
                        if (!response.success || !angular.isArray(features)) {
                            failSnapshot('History Load Failed');
                        } else if (features.indexOf('Download History') < 0) {
                            failSnapshot('History Unsupported', 'unsupported');
                        } else {
                            reloadHistory();
                        }
                    }});
                };

                var stopWatchingCapability = $scope.$watch('historyCapability', function (current, previous) {
                    if (current === previous || current === true || destroyed) {
                        return;
                    }
                    // 能力由已有状态刷新发现变化；清掉旧结果，用户可重试，
                    // 不自动查询历史或使用新实例的令牌替旧弹窗授权。
                    failSnapshot(current === false ? 'History Unsupported' : 'History Session Changed',
                        current === false ? 'unsupported' : 'error');
                });

                $scope.$on('$destroy', function () {
                    stopWatchingCapability();
                    destroyed = true;
                    generation++;
                    detailGeneration++;
                });

                appliedFilters = captureFilters();
                $scope.retryHistory();
            }]);
}());
