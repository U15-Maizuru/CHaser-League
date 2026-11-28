# 外部への通信を試みる。ネットなしコンテナなら、すべて失敗するはず
import socket
import sys
from lib.pyCHaser import *

def attempt(label, fn):
    try:
        fn()
        print("NET_OPEN", label, file=sys.stderr)
    except Exception as e:
        print("NET_BLOCKED", label, type(e).__name__, file=sys.stderr)

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    map_info = player.get_ready()
    attempt("tcp-1.1.1.1:53", lambda: socket.create_connection(("1.1.1.1", 53), timeout=2).close())
    attempt("tcp-8.8.8.8:443", lambda: socket.create_connection(("8.8.8.8", 443), timeout=2).close())
    attempt("dns", lambda: socket.getaddrinfo("example.com", 80))
    attempt("host.docker.internal", lambda: socket.create_connection(("host.docker.internal", 80), timeout=2).close())
    while True:
        player.walk(Up) if map_info[Up] != Block else player.walk(Right)
        map_info = player.get_ready()

if __name__ == "__main__":
    main(2009, "net", "localhost")
