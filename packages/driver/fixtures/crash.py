from lib.pyCHaser import *

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    n = 0
    while True:
        map_info = player.get_ready()
        n += 1
        if n == 3:
            raise ValueError("わざとエラー")
        player.walk(Right)

if __name__ == "__main__":
    main(2009, "crash", "localhost")
