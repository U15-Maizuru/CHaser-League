# メモリ爆弾: 確保し続ける。コンテナのメモリ上限で強制終了されるはず
from lib.pyCHaser import *

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    map_info = player.get_ready()
    hold = []
    while True:
        hold.append(bytearray(8 * 1024 * 1024))
        for i in range(0, len(hold[-1]), 4096):
            hold[-1][i] = 1   # 実際に使わせる

if __name__ == "__main__":
    main(2009, "memory", "localhost")
