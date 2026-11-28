# player
import argparse
import random
from lib.pyCHaser import * # lib/pyCHaser.py

"""
[field_e / fe_looker] 毎ターンlookしてから動く

1ターンおきに進行方向へlookし（非移動手が多い）、その間は直進して壁で曲がる。

tools/generate_field_e.py が生成した。評価場E（run5 gen4）の素朴な相手。
"""

player = None
map_info = []
current_dir = Left
turn_counter = 0
opposite = {Up: Down, Down: Up, Left: Right, Right: Left}
orth = (Up, Down, Left, Right)


# 自滅の防止 (リーグで足した): アイテムのマスに入ると、移動元がブロックになる。入った先の両隣がともにブロックだと、
# 先 (2マス先は見えない) もふさがっていた場合に、四方を囲まれて負ける。両隣がともにブロックのアイテムは、取らない。
LATERAL = {Up: (UpLeft, UpRight), Down: (DownLeft, DownRight), Left: (UpLeft, DownLeft), Right: (UpRight, DownRight)}


def safe_to_enter(d):
    """隣のマス d へ歩いて入ってよいか (ブロックでなく、アイテムなら四方を囲まれる恐れがないこと)"""
    if map_info[d] == Block:
        return False
    if map_info[d] == Item:
        a, b = LATERAL[d]
        return not (map_info[a] == Block and map_info[b] == Block)
    return True


def main(port, name, host):
    global player, map_info
    player = Client(port=port, name=name, host=host)

    while True:
        global current_dir, turn_counter
        map_info = player.get_ready()
        turn_counter += 1

        def go(direction):
            global current_dir
            player.walk(direction)
            current_dir = direction

        def open_dirs():
            return [d for d in orth if safe_to_enter(d)]

        # 隣接した敵は撃つ
        for d in orth:
            if map_info[d] == Enemy:
                player.put(d)
                return_flag = True
                break
        else:
            return_flag = False
        if return_flag:
            continue

        # 見えている隣接アイテムは取る
        items = [d for d in orth if map_info[d] == Item and safe_to_enter(d)]
        if True and items:
            go(items[0])
            continue

        if turn_counter % 2 == 1:
            player.look(current_dir)
        elif safe_to_enter(current_dir):
            go(current_dir)
        else:
            opts = [d for d in open_dirs() if d != opposite[current_dir]] or open_dirs()
            if opts:
                go(random.choice(opts))
            else:
                player.look(current_dir)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument('-p', '--port', default=2009)
    parser.add_argument('-n', '--name', default='fe_looker')
    parser.add_argument('-i', '--host', default='localhost')
    args = parser.parse_args()
    main(port=args.port, name=args.name, host=args.host)
