from lib.pyCHaser import *

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    map_info = player.get_ready()
    while True:   # 応答を返さない
        pass

if __name__ == "__main__":
    main(2009, "loop", "localhost")
