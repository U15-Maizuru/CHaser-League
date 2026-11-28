# player
import argparse
from lib.pyCHaser import * # lib/pyCHaser.py

"""
[gen9 / trap_escape_memory1] 動的封鎖×極限近距離集中×退路確保型（escape_route×memory=1）

[取得ゲート(look)追加版] 両隣がBlockのアイテムは、先のマスをlook()で確かめ、Blockなら見送る。見送りで合法手が空になったとき、後ろがBlockなら歩かずlookする（tools/add_pickup_gate.py で追加。戦略は元のまま）。

escape_route を保ったまま memory_pursuit_range を2→1へさらに縮小した構成。
gen5〜gen8で一貫していた「縮小するほど勝率は伸びるが安全性は4付近がピーク」
というトレードオフが、より極端な値でどうなるかを確認する。

このファイルは tools/generate_gen9_bots.py によって生成された。
CHaserのユーザープログラム形式（Client APIベース）で、そのままアップロード
または `python trap_escape_memory1.py` で実行できる。

get_ready() → 行動関数 → get_ready() → ... の順で必ず処理を行う．
行動関数は「内容(方向)」で示す．内容は「walk」「look」「search」「put」の4種類．
方向は「Right」「Up」「Left」「Down」の4種類．
マスの情報は「Floor」なし／「Enemy」相手／「Block」ブロック／「Item」アイテム．
"""

player = None
map_info = []  # 周辺情報を保存するリスト

# 自己位置（デッドレコニング。スポーン地点を原点(0,0)とする＝「自陣」の基準点）
my_x, my_y = 0, 0
current_dir = Left  # 直前の移動方向
memory = {}  # (x, y) -> Floor/Block/Item の実測記憶（Enemyは書かない）
last_visit_turn = {}  # (x, y) -> 最後に訪れたターン
turn_counter = 0
gate_look_turn = -999  # 取得ゲートで最後にlookしたターン（敵が先のマスに居て見えない場合の無限lookを防ぐ）
last_enemy_pos = None  # 直近に実測した敵の絶対座標
last_enemy_turn = -999  # 上記を観測したターン

# 記憶を頼りに追いかけるアイテムの探索距離の上限（遠すぎる記憶は無視して探索を優先）
MEMORY_PURSUIT_RANGE = 1

opposite = {Up: Down, Down: Up, Left: Right, Right: Left}
orth_delta = {Up: (0, -1), Down: (0, 1), Left: (-1, 0), Right: (1, 0)}
# 斜め方向に敵がいる場合の回避先候補（敵と反対側の直交方向を優先順に）
diagonal_escapes = {
    UpLeft: (Down, Right),
    UpRight: (Down, Left),
    DownLeft: (Up, Right),
    DownRight: (Up, Left),
}
# 斜め方向にアイテムがある場合の接近先候補（アイテム側の直交方向を優先順に）
diagonal_approaches = {
    UpLeft: (Up, Left),
    UpRight: (Up, Right),
    DownLeft: (Down, Left),
    DownRight: (Down, Right),
}
# 周囲9マス配列のインデックス（UpLeft〜DownRight）から座標オフセットへの対応表
neighbor_offset = {i: (i % 3 - 1, i // 3 - 1) for i in range(9) if i != Center}


# 自滅の防止 (リーグで足した): 自分でブロックを置いて、四方をふさいでしまうと負ける。敵に当てる攻撃 (敵が埋まる) は対象外。
def put_would_enclose_self(d):
    """方向 d にブロックを置くと、自分の四方がすべてブロックになるか"""
    return map_info[d] != Enemy and all(map_info[o] == Block for o in (Up, Down, Left, Right) if o != d)


def main(port, name, host):
    global player, map_info

    # サーバーと接続
    player = Client(port=port, name=name, host=host)

    while True:
        """
        ここから下に戦略プログラムを書く
        """
        global my_x, my_y, current_dir, memory, last_visit_turn, turn_counter, last_enemy_pos, last_enemy_turn

        # 準備完了 & 周辺探査
        map_info = player.get_ready()
        turn_counter += 1

        def move(direction):
            global my_x, my_y, current_dir
            player.walk(direction)
            dx, dy = orth_delta[direction]
            last_visit_turn[(my_x + dx, my_y + dy)] = turn_counter
            my_x += dx
            my_y += dy
            current_dir = direction

        def remember(x, y, value):
            # Enemyは一時的な情報なので記憶に残さない（実際の床情報を失ってしまうため）
            if value != Enemy:
                memory[(x, y)] = value

        def pickup_verdict(direction):
            # directionのマスがItemのとき、取ってよいかを "go" / "skip" / "look" で返す。
            # アイテムを取ると移動元がBlockになる（process_walk）ので、取った先の残り3方向
            # （両隣と先）がすべてBlockなら四方封じ込めで即死する。両隣は今の3x3で見えるが、
            # 先は2マス先なので記憶かlookでしか分からない。
            if map_info[direction] != Item:
                return "go"
            dx, dy = orth_delta[direction]
            side_a = map_info[(dy + dx + 1) * 3 + (dx - dy + 1)]
            side_b = map_info[(dy - dx + 1) * 3 + (dx + dy + 1)]
            if side_a == Block and side_b == Block:
                beyond = memory.get((my_x + dx * 2, my_y + dy * 2))
                if beyond is None:
                    # 直前にlookしても見えなかったなら、敵がそのマスに居る（敵はBlockではない）
                    if gate_look_turn != turn_counter - 1:
                        return "look"
                elif beyond == Block:
                    return "skip"
            return "go"

        def gate_peek(direction):
            # 取得ゲート専用のlook。2マス先中心の3x3を観測して記憶と敵位置だけを更新する。
            # ボット本来のlook間隔管理（last_look_turn等）には触れない。
            global last_enemy_pos, last_enemy_turn
            dx, dy = orth_delta[direction]
            cx, cy = my_x + dx * 2, my_y + dy * 2
            readings = player.look(direction) or []
            for index, value in enumerate(readings):
                if index == Center:
                    ox, oy = 0, 0
                else:
                    ox, oy = neighbor_offset[index]
                remember(cx + ox, cy + oy, value)
                if value == Enemy:
                    last_enemy_pos = (cx + ox, cy + oy)
                    last_enemy_turn = turn_counter

        def step_toward(target):
            # targetへ向けて1歩進められればTrueを返す。
            # 安全性は必ず「このターンの実測値map_info」で判定し、記憶（古い情報）は使わない。
            tx, ty = target
            dx, dy = tx - my_x, ty - my_y
            if abs(dx) > abs(dy):
                primary, secondary = "h", "v"
            elif abs(dy) > abs(dx):
                primary, secondary = "v", "h"
            else:
                primary, secondary = ("h", "v") if current_dir in (Left, Right) else ("v", "h")

            def axis_dir(axis):
                if axis == "h":
                    return Right if dx > 0 else Left if dx < 0 else None
                return Down if dy > 0 else Up if dy < 0 else None

            for direction in (axis_dir(primary), axis_dir(secondary)):
                if direction is not None and (map_info[direction] == Floor or (map_info[direction] == Item and pickup_verdict(direction) == 'go')):
                    move(direction)
                    return True
            return False

        def attack_adjacent_enemy():
            for direction in (Up, Down, Right, Left):
                if map_info[direction] == Enemy:
                    player.put(direction)
                    return True
            return False

        def evade_diagonal_enemy():
            for diagonal, escapes in diagonal_escapes.items():
                if map_info[diagonal] == Enemy:
                    for escape_dir in escapes:
                        if map_info[escape_dir] != Block and (map_info[escape_dir] != Item or pickup_verdict(escape_dir) == 'go'):
                            move(escape_dir)
                            return True
            return False

        def grab_visible_item():
            global gate_look_turn
            for direction in (Up, Down, Right, Left):
                if map_info[direction] == Item:
                    verdict = pickup_verdict(direction)
                    if verdict == "look":
                        gate_look_turn = turn_counter
                        gate_peek(direction)
                        return True
                    if verdict == "go":
                        move(direction)
                        return True
            for diagonal, approaches in diagonal_approaches.items():
                if map_info[diagonal] == Item:
                    for approach_dir in approaches:
                        if map_info[approach_dir] != Block and (map_info[approach_dir] != Item or pickup_verdict(approach_dir) == 'go'):
                            move(approach_dir)
                            return True
            return False

        def pursue_remembered_item():
            # 記憶の中から最も近いアイテム（近距離のみ）を毎ターン選び直して向かう
            # 注意: このwhileループ内ではtransform_code()がcontinueを全て
            # 「return True」に変換してしまうため、continueは使わずif/elseで絞り込む。
            nearest_item = None
            nearest_key = None
            for (x, y), value in memory.items():
                if value == Item:
                    manhattan = abs(x - my_x) + abs(y - my_y)
                    if manhattan <= MEMORY_PURSUIT_RANGE:
                        key = (manhattan, max(abs(x - my_x), abs(y - my_y)), y, x)
                        if nearest_key is None or key < nearest_key:
                            nearest_key = key
                            nearest_item = (x, y)
            return nearest_item is not None and step_toward(nearest_item)

        def seal_behind_if_pursued():
            # 直近の敵目撃方向を、putで塞いで追跡を妨害する（移動はせずこのターンの行動を消費する）
            recent_enemy = last_enemy_pos is not None and turn_counter - last_enemy_turn <= 3
            if recent_enemy:
                # 進行方向の逆に固定せず、敵の相対位置に最も向いている方向（ブロックでないもの）を選ぶ
                ex, ey = last_enemy_pos
                best_direction, best_dot = None, 0
                for direction in (Up, Down, Left, Right):
                    if map_info[direction] == Block or put_would_enclose_self(direction):
                        continue
                    dx, dy = orth_delta[direction]
                    dot = (ex - my_x) * dx + (ey - my_y) * dy
                    if dot > best_dot:
                        best_direction, best_dot = direction, dot
                if best_direction is not None:
                    player.put(best_direction)
                    return True
            return False

        def wander():
            # 既知のアイテムが無い場合はブロックがない方向に進む（直前の後退方向は避ける）
            legal_moves = [
                direction
                for direction in (Up, Down, Left, Right)
                if map_info[direction] != Block and (map_info[direction] != Item or pickup_verdict(direction) == 'go') and current_dir != opposite[direction]
            ]
            if legal_moves:
                recent_enemy = (
                    last_enemy_pos is not None
                    and turn_counter - last_enemy_turn <= 3
                )

                def rank(direction):
                    dx, dy = orth_delta[direction]
                    nx, ny = my_x + dx, my_y + dy
                    home_key = 0
                    combat_key = 0
                    escape_key = 0
                    if recent_enemy:
                        open_exits = 0
                        known_exits = 0
                        for ex_dx, ex_dy in ((0, -1), (0, 1), (-1, 0), (1, 0)):
                            cell = memory.get((nx + ex_dx, ny + ex_dy))
                            if cell is not None:
                                known_exits += 1
                                if cell != Block:
                                    open_exits += 1
                        if known_exits > 0:
                            escape_key = -open_exits  # 既知の出口が多い（行き止まりでない）マスを優先
                    frontier_key = last_visit_turn.get((nx, ny), -1)
                    return (home_key, combat_key, escape_key, frontier_key)

                best = min(rank(direction) for direction in legal_moves)
                best_moves = [direction for direction in legal_moves if rank(direction) == best]
                move(random.choice(best_moves))
            else:
                # 進めない場合は後退
                back = opposite[current_dir]
                if map_info[back] != Block:
                    move(back)
                else:
                    player.look(current_dir)  # 歩くとBlockへ入って即死するので、移動しない行動で1ターンを消費する

        # --- 記憶を更新（無料の観測データのみ使用） ---
        for index, (dx, dy) in neighbor_offset.items():
            remember(my_x + dx, my_y + dy, map_info[index])
            if map_info[index] == Enemy:
                last_enemy_pos = (my_x + dx, my_y + dy)
                last_enemy_turn = turn_counter

        # プレイヤーが隣接している場合はput（最優先。どの性格でも確実な1killは常に取る）
        if attack_adjacent_enemy():
            continue

        # 斜めに相手がいる場合は回避
        if evade_diagonal_enemy():
            continue

        # アイテム優先（直接見えているもの、直交・斜め）
        if grab_visible_item():
            continue

        # 記憶しているアイテムへ誘導的に向かう
        if pursue_remembered_item():
            continue

        # 追っ手が背後にいるなら罠（put）で追跡を妨害する
        if seal_behind_if_pursued():
            continue

        # 探索: 既知のアイテムが無ければ移動して探す
        wander()

"""
        ここから上に戦略プログラムを書く
"""


"""
python trap_escape_memory1.py のようにこのファイルを直接実行すると，
__name__ は "__main__" となる．これを利用して main() を実行する．
"""
if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument('-p', '--port', default=2009)
    parser.add_argument('-n', '--name', default='罠設置退路確保記憶追跡1')
    parser.add_argument('-i', '--host', default='localhost')

    args = parser.parse_args()

    main(port=args.port, name=args.name, host=args.host)
