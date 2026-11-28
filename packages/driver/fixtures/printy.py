import argparse
from lib.pyCHaser import *  # lib/pyCHaser.py

player = None
map_info = []

def main(port, name, host):
    global player, map_info

    # サーバーと接続
    player = Client(port=port, name=name, host=host)

    while True:
        # 準備完了 & 周辺探査
        map_info = player.get_ready()
        print("map_info =", map_info)
        # ブロックがなければ上へ、あれば右へ
        if map_info[Up] != Block:
            player.walk(Up)
        else:
            player.walk(Right)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("-p", "--port", default=2009)
    parser.add_argument("-n", "--name", default="player")
    parser.add_argument("-i", "--host", default="localhost")
    args = parser.parse_args()
    main(port=args.port, name=args.name, host=args.host)
