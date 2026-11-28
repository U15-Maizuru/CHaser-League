from lib.pyCHaser import *

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    while True:
        map_info = player.get_ready()
        print("x" * 100000)           # 標準出力
        import sys
        print("y" * 100000, file=sys.stderr)   # 標準エラー
        if map_info[Up] != Block:
            player.walk(Up)
        else:
            player.walk(Right)

if __name__ == "__main__":
    main(2009, "flood", "localhost")
