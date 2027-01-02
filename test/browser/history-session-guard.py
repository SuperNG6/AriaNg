#!/usr/bin/env python3
"""Real Chromium regression with a controllable same-address RPC server.

Requires Python Playwright and a Chromium executable. Run against either built
distribution; the fixture deliberately replaces the logical server without a
transport disconnect (so all global-stat requests continue to succeed).
"""
import argparse
import collections
import http.server
import json
import socket
import threading
import time
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class Fixture:
    sessions = {"A": "a" * 40, "B": "b" * 40, "old": None}
    mismatch = "Download history session changed; refresh the list"

    def __init__(self):
        self.current = "A"
        self.supported = True
        self.calls = []
        self.items = {"A": [self.item("A-archive.zip")],
                      "B": [self.item("B-unrelated.pdf")],
                      "old": [self.item("pre-release.zip")]}

    @staticmethod
    def item(name):
        return {
            "id": "1", "gid": "0000000000000001", "name": name,
            "endedAtMs": str(int(time.time() * 1000)),
            "status": "completed", "protocol": "http",
            "dir": "/fixture", "totalBytes": "10", "completedBytes": "10",
            "selectedBytes": "10", "selectedCount": "1", "fileCount": "1"
        }

    @staticmethod
    def paused_task(gid):
        return {
            "gid": gid, "status": "paused", "dir": "/fixture",
            "bittorrent": {"mode": "multi", "info": {"name": "moving"}},
            "totalLength": "20", "completedLength": "0", "numPieces": "1",
            "pieceLength": "16384", "bitfield": "00",
            "files": [{"index": str(i), "path": f"/fixture/moving/{i}.bin",
                       "selected": "true", "length": "10", "completedLength": "0",
                       "uris": []} for i in (1, 2)]
        }

    def new_a(self):
        self.current = "A"
        self.items["A"] = [self.item("A-archive.zip")]
        self.items["B"] = [self.item("B-unrelated.pdf")]

    def rpc(self, request):
        method = request.get("method")
        params = request.get("params") or []
        self.calls.append((method, params, self.current, self.supported))
        result = None
        error = None
        session_id = self.sessions[self.current]
        items = self.items[self.current]
        if method == "aria2.getGlobalStat":
            result = {k: "0" for k in ("downloadSpeed", "uploadSpeed", "numActive",
                                      "numWaiting", "numStopped", "numStoppedTotal")}
        elif method == "aria2.getVersion":
            result = {"version": "1.37.0", "enabledFeatures": ["Download History"] if self.supported else []}
        elif method == "aria2.getSessionInfo":
            result = {"sessionId": session_id or "old-session"}
        elif method in ("aria2.tellActive", "aria2.tellWaiting", "aria2.tellStopped"):
            result = []
        elif method == "aria2.getGlobalOption":
            result = {"dir": "/fixture", "max-concurrent-downloads": "5"}
        elif method == "aria2.tellStatus":
            result = self.paused_task(params[0])
        elif method == "system.multicall" and params[0][0]["methodName"] == "aria2.tellStatus":
            result = [[self.paused_task(params[0][0]["params"][0])]]
        elif method == "aria2.changeOption":
            error = "Cannot change options while paused files are being moved."
        elif method == "aria2.getDownloadHistory" and self.supported:
            options = params[0] if params else {}
            if options.get("sessionId", session_id) != session_id:
                error = self.mismatch
            else:
                result = {"items": items, "nextCursor": None}
                if session_id:
                    result["sessionId"] = session_id
        elif method in ("aria2.removeDownloadHistory", "aria2.purgeDownloadHistory",
                        "aria2.getDownloadHistoryDetail"):
            # Unsafe old prerelease intentionally accepts unversioned names.
            if self.current == "old" and self.supported:
                if method != "aria2.getDownloadHistoryDetail":
                    items.clear()
                    result = {"removedCount": "1"}
                else:
                    result = items[0]
            else:
                error = "Method not found"
        elif self.supported and session_id and method in (
                "aria2.removeDownloadHistoryV2", "aria2.purgeDownloadHistoryV2",
                "aria2.getDownloadHistoryDetailV2"):
            if method == "aria2.getDownloadHistoryDetailV2":
                token = params[1].get("sessionId") if len(params) >= 2 else None
            else:
                token = params[-1] if params else None
            if token != session_id:
                error = self.mismatch
            elif method == "aria2.getDownloadHistoryDetailV2":
                result = dict(items[0], totalFileCount="1", files=[])
            else:
                count = len(items)
                items.clear()
                result = {"removedCount": str(count)}
        else:
            error = "Method not found"
        answer = {"jsonrpc": "2.0", "id": request.get("id")}
        if error:
            answer["error"] = {"code": 1, "message": error}
        else:
            answer["result"] = result
        return answer


def run(browser, web, protocol, evidence):
    fixture = Fixture()
    rpc_port = free_port()
    context = browser.new_context(viewport={"width": 1100, "height": 780})
    options = {
        "language": "en", "theme": "light", "rpcHost": "127.0.0.1",
        "rpcPort": str(rpc_port), "protocol": protocol, "httpMethod": "POST",
        "rpcInterface": "jsonrpc", "globalStatRefreshInterval": 1000,
        "downloadTaskRefreshInterval": 0
    }
    context.add_init_script(script="localStorage.setItem('AriaNg.Options'," +
                            json.dumps(json.dumps(options)) + ");")
    if protocol == "ws":
        def ws_handler(ws):
            ws.on_message(lambda payload: ws.send(json.dumps(fixture.rpc(json.loads(payload)))))
        context.route_web_socket(f"ws://127.0.0.1:{rpc_port}/jsonrpc", ws_handler)

    def route_handler(route):
        if route.request.url.startswith(f"http://127.0.0.1:{rpc_port}/jsonrpc"):
            data = fixture.rpc(route.request.post_data_json)
            route.fulfill(status=200, content_type="application/json",
                          headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(data))
        elif route.request.url.startswith(web):
            route.continue_()
        else:
            route.abort()
    context.route("**/*", route_handler)
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.goto(web + "#!/history")
    page.get_by_text("A-archive.zip", exact=True).wait_for(timeout=15000)
    assert not page.locator(".history-moved").count()
    sidebar = page.locator('a[href="#!/history"]')
    sidebar.wait_for(state="visible")
    cases = []

    def idle_probes():
        before = collections.Counter(c[0] for c in fixture.calls)
        page.wait_for_timeout(12500)
        after = collections.Counter(c[0] for c in fixture.calls)
        assert all(after[m] == before[m] for m in after if "DownloadHistory" in m)
        count = after["aria2.getVersion"] - before["aria2.getVersion"]
        assert 1 <= count <= 2, (before, after)
        return count

    idle_inside = idle_probes()
    print(protocol, "idle inside history: version probes", idle_inside, flush=True)

    def confirm():
        modal = page.locator(".sweet-alert.visible button.confirm")
        modal.wait_for()
        page.wait_for_timeout(400)
        modal.click()

    def refresh():
        page.get_by_role("button", name="Retry", exact=True).click()
        page.get_by_text("A-archive.zip", exact=True).wait_for()

    for mode in ("single", "bulk", "purge"):
        fixture.new_a()
        if mode != "single":
            refresh()
        if mode == "single":
            page.locator(".history-row-delete").click()
        elif mode == "bulk":
            page.locator(".history-check input").check()
            page.locator(".history-delete-selected").click()
        else:
            page.locator(".history-action-danger").first.click()
        # No transport disconnect. The confirmation was rendered for A only.
        fixture.current = "B"
        confirm()
        page.get_by_text("The aria2 instance or history view changed. Refresh and confirm again.", exact=True).wait_for()
        assert len(fixture.items["B"]) == 1
        assert len(fixture.items["A"]) == 1
        expected = "aria2.purgeDownloadHistoryV2" if mode == "purge" else "aria2.removeDownloadHistoryV2"
        actual = [c for c in fixture.calls if c[0] == expected][-1]
        assert actual[1][-1] == fixture.sessions["A"] and actual[2] == "B", actual
        cases.append(mode + ": stale confirmation rejected; B preserved")
        print(protocol, cases[-1], flush=True)
        if evidence and mode == "single":
            page.screenshot(path=str(evidence / (protocol + "-session-rejected.png")))

    fixture.new_a()
    fixture.items["A"][0].update(completionReason="movedAfterPause", completedBytes="7",
                                 incompleteManualMove="true")
    refresh()
    row = page.locator(".history-task-row")
    row.get_by_text("Moved after pause", exact=True).wait_for()
    row.get_by_text("Manual move (incomplete)", exact=True).wait_for()
    assert not row.locator(".history-status-completed").count()
    page.get_by_text("A-archive.zip", exact=True).click()
    page.locator(".history-summary-name").get_by_text("A-archive.zip", exact=True).wait_for()
    page.locator(".history-metadata").get_by_text("Moved after pause", exact=True).wait_for()
    page.locator(".history-metadata").get_by_text("The download was incomplete", exact=False).wait_for()
    page.locator(".history-summary").get_by_text("Manual move (incomplete)", exact=True).wait_for()
    cases.append("incomplete manual moves are marked in list and detail")
    detail = [c for c in fixture.calls if c[0] == "aria2.getDownloadHistoryDetailV2"][-1]
    assert detail[1][1]["sessionId"] == fixture.sessions["A"]
    page.get_by_role("button", name="Close", exact=True).click()
    page.locator(".history-row-delete").click()
    confirm()
    page.get_by_text("No download history matches.", exact=True).wait_for()
    assert not fixture.items["A"] and fixture.items["B"]
    cases.append("valid V2 detail and delete")
    print(protocol, cases[-1], flush=True)

    fixture.new_a()
    page.locator(".history-header-actions button").first.click()
    page.get_by_text("A-archive.zip", exact=True).wait_for()
    assert not page.locator(".history-moved").count()
    page.locator(".history-row-delete").click()
    fixture.current = "old"
    confirm()
    page.get_by_role("button", name="Retry", exact=True).wait_for()
    assert fixture.items["old"], "unsafe prerelease accepted an old mutator"
    page.get_by_role("button", name="Retry", exact=True).click()
    page.get_by_text("This aria2 instance needs an update to safely use download history.", exact=True).wait_for()
    assert not page.locator(".history-row-delete").count()
    assert not page.locator(".history-action-danger").count()
    cases.append("unguarded old history core cannot receive destructive legacy RPC")
    print(protocol, cases[-1], flush=True)

    # Old-stable downgrade and upgrade happen wholly between polling requests.
    fixture.current = "A"
    fixture.supported = False
    page.goto(web + "#!/downloading")
    sidebar.wait_for(state="hidden", timeout=15000)
    assert not sidebar.is_visible()
    fixture.supported = True
    sidebar.wait_for(state="visible", timeout=15000)
    cases.append("same-address bidirectional capability revalidation")
    print(protocol, cases[-1], flush=True)

    # No extra history list/detail/mutation calls while outside history page.
    idle_outside = idle_probes()
    # Direct checkboxes submit immediately, without the Choose Files toolbar.
    page.goto(web + "#!/task/detail/0000000000000001")
    page.get_by_text("Files", exact=True).first.click()
    page.locator('label[for="file_1"]').click()
    page.locator(".sweet-alert").get_by_text("Files are being moved.", exact=False).wait_for()
    expect(page.locator("#file_1")).to_be_checked()
    cases.append("busy move rejects direct file selection and restores the checkbox")
    assert not errors, errors
    context.close()
    return {"protocol": protocol, "cases": cases, "pageErrors": errors,
            "idleHistoryRpc": 0, "idleVersionProbesInside": idle_inside,
            "idleVersionProbesOutside": idle_outside}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, required=True)
    parser.add_argument("--browser", required=True)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.out:
        args.out.mkdir(parents=True, exist_ok=True)

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *pos, **kwargs):
            super().__init__(*pos, directory=str(args.dist.resolve()), **kwargs)

        def log_message(self, *unused):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=args.browser, headless=True,
                                         args=["--no-sandbox"])
            results = [run(browser, f"http://127.0.0.1:{server.server_port}/", protocol, args.out)
                       for protocol in ("http", "ws")]
            browser.close()
        print(json.dumps(results, indent=2, ensure_ascii=False))
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
