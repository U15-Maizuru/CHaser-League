# fork 爆弾: プロセスを増やし続ける。コンテナの --pids-limit で止まるはず
import os
import sys
import time
from lib.pyCHaser import *

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    map_info = player.get_ready()
    children = 0
    try:
        for _ in range(500):
            pid = os.fork()
            if pid == 0:
                time.sleep(5)
                os._exit(0)
            children += 1
    except OSError as e:
        print("FORK_BLOCKED", file=sys.stderr)
    print("FORK_CHILDREN=%d" % children, file=sys.stderr)
    while True:
        player.walk(Up) if map_info[Up] != Block else player.walk(Right)
        map_info = player.get_ready()

if __name__ == "__main__":
    main(2009, "fork", "localhost")
