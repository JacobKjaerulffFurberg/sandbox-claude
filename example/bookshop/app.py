"""A small bookshop page. It gets its books from bookshop-api."""
import html
import json
import os
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

API = os.environ.get("API_URL", "http://bookshop-api:8080")
STYLE = "body{font:18px system-ui;max-width:32rem;margin:4rem auto}li{padding:.6rem 0;border-bottom:1px solid #ddd}"


class Page(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            with urllib.request.urlopen(f"{API}/books", timeout=5) as reply:
                books = json.load(reply)
            body = "<ul>" + "".join(f"<li>{html.escape(book['title'])}</li>" for book in books) + "</ul>"
        except OSError:
            body = f"<p>bookshop-api does not answer at {html.escape(API)}.</p>"
        page = f"<!doctype html><title>Bookshop</title><style>{STYLE}</style><h1>Bookshop</h1>{body}".encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(page)))
        self.end_headers()
        self.wfile.write(page)


ThreadingHTTPServer(("0.0.0.0", 8000), Page).serve_forever()
