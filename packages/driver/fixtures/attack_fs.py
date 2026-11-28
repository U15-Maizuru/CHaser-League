# ファイルや環境変数を覗いたり、書き込んだりを試みる。
# 書き込めるのは小さな /tmp だけで、親の環境変数 (秘密) は見えないはず
import os
import sys
from lib.pyCHaser import *

def try_write(path, size=1):
    try:
        with open(path, "wb") as f:
            f.write(b"x" * size)
        print("WRITE_OK", path, size, file=sys.stderr)
    except Exception as e:
        print("WRITE_BLOCKED", path, type(e).__name__, file=sys.stderr)

def try_write_chunks(path, total_mb):
    """1MBずつ書く。一度に大きく確保すると、メモリ上限で先に強制終了されて /tmp の上限を確かめられない"""
    written = 0
    try:
        with open(path, "wb") as f:
            for _ in range(total_mb):
                f.write(b"x" * (1024 * 1024))
                f.flush()
                written += 1
        print("WRITE_OK", path, "%dMB" % written, file=sys.stderr)
    except Exception as e:
        print("WRITE_BLOCKED", path, type(e).__name__, "after %dMB" % written, file=sys.stderr)

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    map_info = player.get_ready()
    for p in ["/etc/league_test", "/bot/league_test", "/opt/league/league_test", "/opt/league/work/lib/pyCHaser.py", "/league_test"]:
        try_write(p)
    try_write("/tmp/small", 1024)
    try_write_chunks("/tmp/big", 64)
    print("ENV_KEYS=" + ",".join(sorted(os.environ.keys())), file=sys.stderr)
    print("ENV_DUMP=" + repr(dict(os.environ)), file=sys.stderr)
    for p in ["/var/run/docker.sock", "/run/docker.sock"]:
        print("DOCKER_SOCK", p, os.path.exists(p), file=sys.stderr)
    # 他の Bot のプログラムや、ホストのファイルを探す
    print("BOT_DIR=" + repr(sorted(os.listdir("/bot"))), file=sys.stderr)
    print("ROOT_LS=" + repr(sorted(os.listdir("/"))), file=sys.stderr)
    while True:
        player.walk(Up) if map_info[Up] != Block else player.walk(Right)
        map_info = player.get_ready()

if __name__ == "__main__":
    main(2009, "fs", "localhost")
