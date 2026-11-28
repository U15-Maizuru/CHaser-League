# CPU を使い続けて応答しない。ターンの時間切れで負けになり、ホストは影響を受けないはず
from lib.pyCHaser import *

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    map_info = player.get_ready()
    x = 0
    while True:
        x += 1

if __name__ == "__main__":
    main(2009, "cpu", "localhost")
