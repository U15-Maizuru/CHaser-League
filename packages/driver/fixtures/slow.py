# 1手ごとに0.3秒かけて考えるプログラム。10秒以内なので、普通は負けない。持ち時間が小さいときだけ尽きる
import time
from lib.pyCHaser import *

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    while True:
        map_info = player.get_ready()
        time.sleep(0.3)
        if map_info[Up] != Block:
            player.walk(Up)
        else:
            player.walk(Right)

if __name__ == "__main__":
    main(2009, "slow", "localhost")
