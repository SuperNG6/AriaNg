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

                $scope.historyFilters = {query: '', status: '', protocol: '', from: null, to: null};
                $scope.historyGroups = [];
                $scope.historySelected = {};
                $scope.historyState = 'loading';
                $scope.historyBusy = false;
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
                        item.statusLabel = item.status === 'completed' ? 'Completed' :
                            (item.status === 'removed' ? 'Removed' : 'History Failed');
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

                var loadPage = function () {
                    var request = ++generation;
                    $scope.historyBusy = true;
                    $scope.historyState = 'loading';
                    $scope.historyGroups = [];
                    $scope.historySelected = {};
                    $scope.historySelectionCount = 0;
                    hideDetail();
                    return aria2RpcService.getDownloadHistory({
                        options: filters(),
                        silent: true,
                        callback: function (response) {
                            if (destroyed || request !== generation) {
                                return;
                            }
                            $scope.historyBusy = false;
                            if (!response.success || !response.data || !angular.isArray(response.data.items)) {
                                $scope.historyState = 'error';
                                return;
                            }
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
                    if (!$scope.historyBusy && nextCursor) {
                        listCursors = listCursors.slice(0, currentPage + 1);
                        listCursors.push(nextCursor);
                        currentPage++;
                        loadPage();
                    }
                };

                $scope.previousHistoryPage = function () {
                    if (!$scope.historyBusy && currentPage > 0) {
                        currentPage--;
                        loadPage();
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
                    var request = ++detailGeneration;
                    $scope.historyDetailBusy = true;
                    $scope.historyDetailError = false;
                    return aria2RpcService.getDownloadHistoryDetail({
                        id: id,
                        options: {fileOffset: offset, fileLimit: filePageSize},
                        silent: true,
                        callback: function (response) {
                            if (destroyed || request !== detailGeneration) {
                                return;
                            }
                            $scope.historyDetailBusy = false;
                            if (!response.success || !response.data) {
                                $scope.historyDetailError = true;
                                return;
                            }
                            detailOffset = offset;
                            $scope.historyDetail = response.data;
                            $scope.historyDetailHasNext = offset + filePageSize < Number(response.data.totalFileCount);
                            $scope.historyDetailHasPrevious = offset > 0;
                            $scope.historyDetailStatusLabel = response.data.status === 'completed' ? 'Completed' :
                                (response.data.status === 'removed' ? 'Removed' : 'History Failed');
                        }
                    });
                };

                $scope.showHistoryDetail = function (item) {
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
                    if ($scope.historyBusy || (!purge && !ids.length)) {
                        return;
                    }
                    ariaNgCommonService.confirm('Confirm', purge ? 'History Confirm Clear' : 'History Confirm Delete',
                        'warning', function () {
                            if (destroyed || $scope.historyBusy) {
                                return;
                            }
                            $scope.historyBusy = true;
                            var request = ++generation;
                            hideDetail();
                            var context = {ids: ids, silent: true, callback: function (response) {
                                if (destroyed || request !== generation) {
                                    return;
                                }
                                $scope.historyBusy = false;
                                if (!response.success) {
                                    $scope.historyState = 'error';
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

                $scope.deleteHistoryItem = function (item) { remove([item.id], false); };
                $scope.deleteHistorySelected = function () {
                    remove(Object.keys($scope.historySelected).filter(function (id) {
                        return $scope.historySelected[id];
                    }), false);
                };
                $scope.purgeHistory = function () { remove([], true); };

                $scope.retryHistory = function () {
                    if ($scope.historyCapability === true) {
                        reloadHistory();
                        return;
                    }
                    aria2RpcService.getVersion({silent: true, callback: function (response) {
                        if (destroyed) {
                            return;
                        }
                        var features = response.data && response.data.enabledFeatures;
                        if (!response.success || !angular.isArray(features)) {
                            $scope.historyState = 'error';
                        } else if (features.indexOf('Download History') < 0) {
                            $scope.historyState = 'unsupported';
                        } else {
                            reloadHistory();
                        }
                    }});
                };

                $scope.$on('$destroy', function () {
                    destroyed = true;
                    generation++;
                    detailGeneration++;
                });

                appliedFilters = captureFilters();
                $scope.retryHistory();
            }]);
}());
