"""MaintKG demosu: web/ klasörünü sunar.

/api/analyze  bir iş emrini çözümler: ne anlaşıldı, grafta nereye oturuyor, geçmişte ne yapılmış, benzer kayıtlar
/api/compare  aynı cümlede bütün yöntemler (yerel dil modeli dahil)

python demo.py            -> http://127.0.0.1:8770
python demo.py --no-open  -> tarayıcı açmadan
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import threading
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from maintkg.data import ROOT
from maintkg.llm import available
from maintkg.service import Service

HOST, PORT = "127.0.0.1", 8770


def start_ollama(service: Service) -> None:
    if not available():
        exe = shutil.which("ollama")
        if exe:
            subprocess.Popen([exe, "serve"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            for _ in range(20):
                if available(1.0):
                    break
                threading.Event().wait(0.5)
    service.check_llm()


class Handler(SimpleHTTPRequestHandler):
    service: Service

    def log_message(self, *args) -> None:
        pass

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, data: dict, status: int = 200) -> None:
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/api/status":
            s = self.service
            if not s.llm_ok:
                s.check_llm()
            return self.send_json({"llm": s.llm_ok, "silver": s.silver is not None, "model": s.llm.model})
        return super().do_GET()

    def do_POST(self) -> None:
        routes = {"/api/analyze": self.service.analyze, "/api/compare": self.service.compare}
        if self.path not in routes:
            return self.send_json({"error": "not found"}, 404)
        try:
            length = min(int(self.headers.get("Content-Length", 0)), 10_000)
            text = str(json.loads(self.rfile.read(length) or b"{}").get("text", ""))
        except (ValueError, AttributeError):
            return self.send_json({"error": "bad request"}, 400)
        return self.send_json(routes[self.path](text))


def serve(port: int = PORT, open_browser: bool = True) -> ThreadingHTTPServer:
    Handler.service = Service()
    threading.Thread(target=start_ollama, args=(Handler.service,), daemon=True).start()
    server = ThreadingHTTPServer((HOST, port), partial(Handler, directory=str(ROOT / "web")))
    url = f"http://{HOST}:{port}/"
    print("MaintKG demo:", url)
    if open_browser:
        webbrowser.open(url)
    return server


if __name__ == "__main__":
    srv = serve(open_browser="--no-open" not in sys.argv)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
