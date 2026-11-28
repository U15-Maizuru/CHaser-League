import random
from lib.pyCHaser import *

random.seed(7)

# 行動は1ターンに1回だけで、その前に get_ready が必要 (本物の CHaser と同じ)

def main(port, name, host):
    player = Client(port=port, name=name, host=host)
    direction = Up
    while True:
        map_info = player.get_ready()
        look_info = player.look(Right)
        map_info = player.get_ready()
        search_info = player.search(Down)
        map_info = player.get_ready()
        result, direction = player.safetyWalk(map_info, direction)
        map_info = player.get_ready()
        result, direction = player.randomWalk(map_info, direction)
        map_info = player.get_ready()
        result, direction = player.alongRightHandWalk(map_info, direction)

if __name__ == "__main__":
    main(2009, "helper", "localhost")
