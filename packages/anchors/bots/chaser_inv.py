# player
import argparse
from lib.pyCHaser import * # lib/pyCHaser.py

"""
[gen10 / gen10_new_inv] 新型・逆順用

inv＋always＋block（run5 のチャンピオン候補）。

このファイルは tools/generate_gen10_bots.py によって生成された。
CHaserのユーザープログラム形式（Client APIベース）で、そのままアップロード
または `python gen10_new_inv.py` で実行できる。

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
last_enemy_pos = None  # 直近に実測した敵の絶対座標
last_enemy_turn = -999  # 上記を観測したターン
last_look_turn = -999  # look()の頻度制御に使用
my_score = 0  # 自分の得点（アイテム取得数）。move()内で数える
SCORE_LOCK = 19  # この得点に達したら静止して逃げ切る（マップ点対称・アイテム35〜37個なので19以上で勝ち確定）
tempo_role = None  # 0=後に動く側（COOL想定: スポーンが左半分） / 1=先に動く側（HOT想定）。search(Left)の壁の位置で判定する
tempo_count = 0  # これまでに差し込んだ非移動手の数
tempo_done = False


def wall_index(ray):
    # ray は 1〜9マス先。k〜9マス先がすべて Block となる最小の k（k<=8）を壁の位置とみなす
    # （外側は全て Block 扱いなので壁より先は Block が続く。途中の単独ブロックとは区別できる）
    for k in range(1, 9):
        if all(ray[i] == Block for i in range(k - 1, 9)):
            return k
    return None
gate_look_turn = -999  # 取得ゲートで最後にlookしたターン（敵が先のマスに居て見えない場合の無限lookを防ぐ）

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
    # 非移動手（look/search/put）を数えるラッパー（run4 gen4）。偶奇は非移動手の回数で決まる
    def _count_nonmove(fn):
        def wrapped(*args, **kwargs):
            global tempo_count
            tempo_count += 1
            return fn(*args, **kwargs)
        return wrapped
    player.look = _count_nonmove(player.look)
    player.search = _count_nonmove(player.search)
    player.put = _count_nonmove(player.put)

    while True:
        """
        ここから下に戦略プログラムを書く
        """
        global my_x, my_y, current_dir, memory, last_visit_turn, turn_counter, last_enemy_pos, last_enemy_turn, last_look_turn, gate_look_turn, my_score, tempo_role, tempo_count, tempo_done

        # 準備完了 & 周辺探査
        map_info = player.get_ready()
        turn_counter += 1

        def move(direction):
            global my_x, my_y, current_dir, my_score
            if map_info[direction] == Item:
                my_score += 1  # 今のget_ready()で見えている隣接マスなので過不足なく数えられる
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

        def bfs_first_step(goal, max_nodes=600):
            # memory辞書を地図として幅優先探索し、goalへの最短経路の1歩目の方向を返す。
            # goalが"unknown"なら「最も近い未探索セル（memoryに無いセル）」、
            # "item_or_unknown"なら「最も近い未探索セルまたは既知のItem」、
            # 座標タプルならそのセルを目標にする。到達できなければNoneを返す。
            # 通行可能とみなすのは「memory上でBlockと分かっていないセル」。未探索セルは
            # 通れるか不明なので経路の途中には使わず、unknown探索の終点としてのみ扱う。
            # 注意: このwhileループ内ではtransform_code()がcontinueを全て「return True」に
            # 変換してしまうため、continueは使わずif/elseで絞り込む。
            start = (my_x, my_y)
            first_dir = {start: None}
            queue = [start]
            head = 0
            found = None
            while found is None and head < len(queue) and head < max_nodes:
                cx, cy = queue[head]
                head += 1
                for direction in (Up, Down, Left, Right):
                    ddx, ddy = orth_delta[direction]
                    nxt = (cx + ddx, cy + ddy)
                    if nxt not in first_dir:
                        # 1歩目の方向は、始点から出た最初の枝の方向を引き継ぐ
                        step_dir = first_dir[(cx, cy)]
                        if step_dir is None:
                            step_dir = direction
                        cell = memory.get(nxt)
                        if cell is None:
                            first_dir[nxt] = step_dir
                            if found is None and goal in ("unknown", "item_or_unknown"):
                                found = step_dir
                        elif cell != Block:
                            first_dir[nxt] = step_dir
                            queue.append(nxt)
                            if found is None:
                                if goal == "item_or_unknown":
                                    if cell == Item:
                                        found = step_dir
                                elif goal != "unknown" and nxt == goal:
                                    found = step_dir
            return found

        def attack_adjacent_enemy():
            for direction in (Up, Down, Right, Left):
                if map_info[direction] == Enemy:
                    player.put(direction)
                    return True
            return False

        def evade_diagonal_enemy():
            # 逃げずに、敵と自分をつなぐ2マスのうち通れる方をputで塞ぐ。
            # 移動しないので隣接を完成させるのは相手側になり、次のこちらの
            # ターンで attack_adjacent_enemy の1killを狙える。
            for diagonal, approaches in diagonal_approaches.items():
                if map_info[diagonal] == Enemy:
                    for approach_dir in approaches:
                        if map_info[approach_dir] != Block and not put_would_enclose_self(approach_dir):
                            player.put(approach_dir)
                            return True
            return False

        def grab_visible_item():
            global gate_look_turn
            for direction in (Up, Down, Right, Left):
                if map_info[direction] == Item:
                    verdict = pickup_verdict(direction)
                    if verdict == "look":
                        gate_look_turn = turn_counter
                        peek(direction)
                        return True
                    if verdict == "go":
                        move(direction)
                        return True
            for diagonal, approaches in diagonal_approaches.items():
                if map_info[diagonal] == Item:
                    for approach_dir in approaches:
                        if map_info[approach_dir] != Block:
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

        def peek(direction):
            # 2マス先を中心とした3x3をlook()で観測し、記憶と敵位置を更新する。
            # get_ready()の3x3では距離1までしか見えず、その距離では相手も同時に
            # こちらを見ているため、先に行動できた側がputで1killを取ってしまう。
            # look()は1ターンを消費する代わりに距離2〜3の敵を先に見つけられる。
            global last_enemy_pos, last_enemy_turn, last_look_turn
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
            last_look_turn = turn_counter

        EXPLORE_HOME_WEIGHT = -0.5  # 正=自陣から遠い未探索セルを優先、負=近い方を優先（run3 gen11）

        def weighted_frontier_step(max_nodes=600):
            # bfs_first_step("unknown") の重み付き版。未探索セル（memoryに無いセル）ごとに
            # 「BFS距離 − 重み × 自陣（原点）からのチェビシェフ距離」を計算し、最小のセルへの1歩目を返す。
            # 注意: continueは使わない（transform_codeがreturn Trueに変換してしまう）。
            weight = EXPLORE_HOME_WEIGHT
            start = (my_x, my_y)
            first_dir = {start: None}
            depth = {start: 0}
            queue = [start]
            head = 0
            best = None
            best_score = None
            while head < len(queue) and head < max_nodes:
                cx, cy = queue[head]
                head += 1
                for direction in (Up, Down, Left, Right):
                    ddx, ddy = orth_delta[direction]
                    nxt = (cx + ddx, cy + ddy)
                    if nxt not in first_dir:
                        step_dir = first_dir[(cx, cy)]
                        if step_dir is None:
                            step_dir = direction
                        cell = memory.get(nxt)
                        if cell is None:
                            first_dir[nxt] = step_dir
                            depth[nxt] = depth[(cx, cy)] + 1
                            unknown_near = 0
                            for gx in range(nxt[0] - 2, nxt[0] + 3):
                                for gy in range(nxt[1] - 2, nxt[1] + 3):
                                    if (gx, gy) not in memory:
                                        unknown_near += 1
                            score = depth[nxt] - weight * max(abs(nxt[0]), abs(nxt[1])) - 0.35 * unknown_near
                            if best_score is None or score < best_score:
                                best_score = score
                                best = step_dir
                        elif cell != Block:
                            first_dir[nxt] = step_dir
                            depth[nxt] = depth[(cx, cy)] + 1
                            queue.append(nxt)
            return best

        def wander():
            # 既知のアイテムが無い場合はブロックがない方向に進む（直前の後退方向は避ける）
            legal_moves = [
                direction
                for direction in (Up, Down, Left, Right)
                if map_info[direction] != Block and current_dir != opposite[direction]
                and (map_info[direction] != Item or pickup_verdict(direction) == 'go')
            ]
            if legal_moves:
                # 1手先だけの貪欲法ではなく、既知の地図上での幅優先探索で目標への
                # 最短経路の1歩目へ進む（経路が無い／進めない場合は従来のrank()に落ちる）
                bfs_dir = weighted_frontier_step()
                if bfs_dir is not None and bfs_dir in legal_moves:
                    move(bfs_dir)
                    return
                recent_enemy = (
                    last_enemy_pos is not None
                    and turn_counter - last_enemy_turn <= 3
                )

                def rank(direction):
                    dx, dy = orth_delta[direction]
                    nx, ny = my_x + dx, my_y + dy
                    home_key = 0
                    combat_key = 0
                    if recent_enemy:
                        ex, ey = last_enemy_pos
                        combat_key = max(abs(nx - ex), abs(ny - ey))  # 敵に近いほど優先
                    frontier_key = last_visit_turn.get((nx, ny), -1)
                    return (home_key, combat_key, frontier_key)

                best = min(rank(direction) for direction in legal_moves)
                best_moves = [direction for direction in legal_moves if rank(direction) == best]
                move(random.choice(best_moves))
            else:
                # 進めない場合は後退。ただし取得ゲートが合法手を消した結果、後ろがBlockのことがある
                # （アイテムを取った直後は移動元がBlockになる）。Blockへ歩くと即死するので、
                # その場合は歩かず、移動しない安全な行動（look）で1ターンを消費する。
                # run3 gen5の実測: この保護が無いと Blockへ歩く自滅が試合の0.45%あった。
                back = opposite[current_dir]
                if map_info[back] != Block:
                    move(back)
                else:
                    player.look(current_dir)

        # --- 記憶を更新（無料の観測データのみ使用） ---
        for index, (dx, dy) in neighbor_offset.items():
            remember(my_x + dx, my_y + dy, map_info[index])
            if map_info[index] == Enemy:
                last_enemy_pos = (my_x + dx, my_y + dy)
                last_enemy_turn = turn_counter

        # 手番の偶奇の調整（run4 gen3）: 先頭で search(Left) して自分のスポーン側（＝先に動く側か）を判定し、
        # 先に動く側は非移動手が奇数回、後に動く側は偶数回になるよう look を足す
        if not tempo_done:
            if tempo_count == 0:
                ray = player.search(Left) or []
                k = wall_index(ray) if len(ray) == 9 else None
                if k is None:
                    tempo_role = 1
                elif k <= 7:
                    tempo_role = 0
                continue
            if tempo_role is None:
                ray = player.search(Up) or []
                tempo_role = 0 if (len(ray) == 9 and wall_index(ray) is not None) else 1
                continue
            target = 1 if tempo_role == 1 else 0
            if tempo_count % 2 != 1 - target:
                player.look(current_dir)
                continue
            tempo_done = True

        # プレイヤーが隣接している場合はput（最優先。どの性格でも確実な1killは常に取る）
        if attack_adjacent_enemy():
            continue

        # 斜めに相手がいる場合は回避
        if evade_diagonal_enemy():
            continue

        # スコアロック: 勝ちが確定したので、得点を追わずその場で待つ（撃つ・斜めを待つは上で処理済み）
        if my_score >= SCORE_LOCK:
            blocked_sides = sum(1 for d in (Up, Down, Left, Right) if map_info[d] == Block)
            if blocked_sides >= 3:
                # 相手が斜めから隣のマスを埋めている。最後の出口が塞がれる前に抜ける
                exits = [d for d in (Up, Down, Left, Right) if map_info[d] != Block and (map_info[d] != Item or pickup_verdict(d) == 'go')]
                if exits:
                    move(exits[0])
                    continue
            peek(current_dir)
            continue

        # 偶奇の追跡補正（run4 gen4）: 序盤以降に自分の非移動手で偶奇が目標とずれたら、移動の前にlookで戻す
        if tempo_done and tempo_count % 2 != (1 - tempo_role) and True:
            player.look(current_dir)
            continue

        # アイテム優先（直接見えているもの、直交・斜め）
        if grab_visible_item():
            continue

        # 記憶しているアイテムへ誘導的に向かう
        if pursue_remembered_item():
            continue

        # 直近4ターン以内に敵を見ていて、前回のlookから3ターン以上
        # 経っていれば、進行方向へlookしてこれから入る領域を確かめる
        if (
            last_enemy_pos is not None
            and turn_counter - last_enemy_turn <= 4
            and turn_counter - last_look_turn >= 3
        ):
            look_dir = current_dir  # これから入る領域の安全確認を優先する
            peek(look_dir)
            continue

        # 探索: 既知のアイテムが無ければ移動して探す
        wander()

"""
        ここから上に戦略プログラムを書く
"""


"""
python gen10_new_inv.py のようにこのファイルを直接実行すると，
__name__ は "__main__" となる．これを利用して main() を実行する．
"""
if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument('-p', '--port', default=2009)
    parser.add_argument('-n', '--name', default='新型・逆順用')
    parser.add_argument('-i', '--host', default='localhost')

    args = parser.parse_args()

    main(port=args.port, name=args.name, host=args.host)
