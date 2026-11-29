# 最初の手の前に print() してから、応答しなくなるプログラム。時間切れで強制終了されても、print() の出力はログに残る
import time
from lib.pyCHaser import *

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    map_info = player.get_ready()
    print("考え中:", map_info)
    while True:
        time.sleep(1)

if __name__ == "__main__":
    main(2009, "print_then_hang", "localhost")
