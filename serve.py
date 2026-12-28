# Serves web/ on http://127.0.0.1:8303 without browser caching, so every reload
# gets the current files (Web MIDI needs a secure context; 127.0.0.1 counts as one).
import functools
import http.server
import os

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'web')


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        self.send_header('Expires', '0')
        super().end_headers()


class Server(http.server.ThreadingHTTPServer):
    # the page asks for all its scripts at once; Windows refuses what exceeds the default queue of 5
    request_queue_size = 64


if __name__ == '__main__':
    handler = functools.partial(NoCacheHandler, directory=WEB)
    with Server(('127.0.0.1', 8303), handler) as httpd:
        print('TD-3 tool on http://127.0.0.1:8303')
        httpd.serve_forever()
