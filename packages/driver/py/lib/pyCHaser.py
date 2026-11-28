# リーグ用の pyCHaser (CPython 用)。提出されたプログラムは書き換えず、`from lib.pyCHaser import *` で
# 本物の pyCHaser と同じ API (Client、Up/Block などの定数、walk/look/search/put、各種ヘルパー) を使う。
#
# 本物の pyCHaser との違いは通信だけ: TCP ソケットの代わりに、起動役 (launcher.py) が用意した
# 審判との通信路で、2文字の命令コード (gr/wr/wu/... ) を送り、10個の整数 (先頭=継続フラグ + 周囲9マス) を受け取る。
# プログラムには先頭を除いた9個のリストを返す。先頭が 0 (ゲーム終了) のときはプログラムをその場で終了する。
#
# 出典: Blockly CHaser の packages/pylib/py/pyCHaser.net.py から、定数・メソッド・ヘルパーを取り込み、
#   __order (ジェネレータ) を blocking な _order に置き換えた。MIT ライセンス (ルートの LICENSE を参照)。
#   あちらの API (定数・メソッド・ヘルパー) を変えたら、ここも合わせる。

import os
import random
import sys

try:
    import __league_channel__ as _channel
except ImportError:
    raise RuntimeError("この pyCHaser はリーグの審判の下でだけ動きます (launcher.py から起動してください)")


def _finish():
    """ゲーム終了: 標準エラーを出し切って、その場でプログラムを終了する。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.flush()
        except Exception:
            pass
    os._exit(0)


COOL = 2009
HOT  = 2010

Floor = 0
Enemy = 1
Block = 2
Item  = 3

UpLeft = 0
Up = 1
UpRight = 2
Left = 3
Center = 4
Right = 5
DownLeft = 6
Down = 7
DownRight = 8

UL = UpLeft
U  = Up
UR = UpRight
L  = Left
C  = Center
R  = Right
DL = DownLeft
D  = Down
DR = DownRight

F = Floor
E = Enemy
B = Block
I = Item



class Client:
    """ネットワーク対戦用クライアント。各メソッドはジェネレータとして動作し、
    py-bridge.js が gen.next(rec_data) でジェネレータを駆動することで
    実際のSocket.IO通信を行う。"""

    def __init__(self, port=None, name=None, host=None):
        self.port = port
        self.name = name
        self.host = host
        self.turn = 0
        self.game_over = False

    def _order(self, order_str):
        """命令コードを審判に送り、返ってきた周辺情報 (9個の整数のリスト) を返す。
        ゲームが終わった (審判が先頭に 0 を返した・通信が閉じた) ときは、プログラムをその場で終了する。"""
        if self.game_over:
            _finish()
        _channel.send_line(order_str)
        line = _channel.read_line()
        if line is None:
            _finish()
        try:
            values = [int(v) for v in line.split()]
        except ValueError:
            _finish()
        if len(values) != 10:
            _finish()
        if values[0] == 0:
            self.game_over = True
            _finish()
        self.turn += 1
        return values[1:]

    # サーバーとの通信で使用されるメソッド群（実物pyCHaserと同一の命令コード）
    def get_ready(self):
        return (self._order("gr"))

    def walk_right(self):
        return (self._order("wr"))

    def walk_up(self):
        return (self._order("wu"))

    def walk_left(self):
        return (self._order("wl"))

    def walk_down(self):
        return (self._order("wd"))

    def look_right(self):
        return (self._order("lr"))

    def look_up(self):
        return (self._order("lu"))

    def look_left(self):
        return (self._order("ll"))

    def look_down(self):
        return (self._order("ld"))

    def search_right(self):
        return (self._order("sr"))

    def search_up(self):
        return (self._order("su"))

    def search_left(self):
        return (self._order("sl"))

    def search_down(self):
        return (self._order("sd"))

    def put_right(self):
        return (self._order("pr"))

    def put_up(self):
        return (self._order("pu"))

    def put_left(self):
        return (self._order("pl"))

    def put_down(self):
        return (self._order("pd"))

    ### action ###

    # 指定方向に移動
    def walk(self, direction):
        action = {
            Up    : self.walk_up,
            Down  : self.walk_down,
            Right : self.walk_right,
            Left  : self.walk_left
        }
        return action[direction]()

    # 指定方向を近隣探査
    def look(self, direction):
        action = {
            Up    : self.look_up,
            Down  : self.look_down,
            Right : self.look_right,
            Left  : self.look_left
        }
        return action[direction]()

    # 指定方向を遠方探査
    def search(self, direction):
        action = {
            Up    : self.search_up,
            Down  : self.search_down,
            Right : self.search_right,
            Left  : self.search_left
        }
        return action[direction]()

    # 指定方向に設置
    def put(self, direction):
        action = {
            Up    : self.put_up,
            Down  : self.put_down,
            Right : self.put_right,
            Left  : self.put_left
        }
        return action[direction]()

    ### direction ###

    # 指定方向の反対方向
    def backward(self, direction):
        backward = {
            Up    : Down,
            Down  : Up,
            Right : Left,
            Left  : Right
        }
        return backward[direction]

    # 指定方向の右方向
    def rightward(self, direction):
        rightward = {
            Up    : Right,
            Down  : Left,
            Right : Down,
            Left  : Up
        }
        return rightward[direction]

    # 指定方向の左方向
    def leftward(self, direction):
        leftward = {
            Up    : Left,
            Down  : Right,
            Right : Up,
            Left  : Down
        }
        return leftward[direction]

    # 指定方向の右前方向
    def forwardRight(self, direction):
        forwardRight = {
            Up    : UpRight,
            Down  : DownLeft,
            Right : DownRight,
            Left  : UpLeft
        }
        return forwardRight[direction]

    # 指定方向の左前方向
    def forwardLeft(self, direction):
        forwardLeft = {
            Up    : UpLeft,
            Down  : DownRight,
            Right : UpRight,
            Left  : DownLeft
        }
        return forwardLeft[direction]

    # 指定方向の右後方向
    def backRight(self, direction):
        backRight = {
            Up    : DownRight,
            Down  : UpLeft,
            Right : DownLeft,
            Left  : UpRight
        }
        return backRight[direction]

    # 指定方向の左後方向
    def backLeft(self, direction):
        backLeft = {
            Up    : DownLeft,
            Down  : UpRight,
            Right : UpLeft,
            Left  : DownRight
        }
        return backLeft[direction]

    # ブロックのない方向にランダム移動
    def randomWalk(self, map_info, direction=None):
        legalMove = []
        for dir in [Up, Down, Left, Right]:
            if map_info[dir] != Block and direction != self.backward(dir):
                legalMove.append(dir)

        if len(legalMove) > 0:
            selectedMove = random.choice(legalMove)
        elif direction is not None:
            selectedMove = self.backward(direction)
        else:
            # 進行方向の指定がなく全方向ブロックのときは、どこにも動けないので任意の方向
            selectedMove = random.choice([Up, Down, Left, Right])

        result = self.walk(selectedMove)
        return result, selectedMove

    # ブロックを避けて指定方向に移動
    def safetyWalk(self, map_info, direction):
        if map_info[direction] != Block:
            selectedMove = direction
        else:
            legalMove = []
            for dir in [self.rightward(direction), self.leftward(direction)]:
                if map_info[dir] != Block:
                    legalMove.append(dir)

            if len(legalMove) > 0:
                selectedMove = random.choice(legalMove)
            else:
                selectedMove = self.backward(direction)

        result = self.walk(selectedMove)
        return result, selectedMove

    # 壁沿いに移動
    def alongRightHandWalk(self, map_info, direction):
        if map_info[self.rightward(direction)] != Block and map_info[self.backRight(direction)] == Block:
            selectedMove = self.rightward(direction)
        elif map_info[direction] != Block:
            selectedMove = direction
        elif map_info[self.rightward(direction)] != Block:
            selectedMove = self.rightward(direction)
        elif map_info[self.leftward(direction)] != Block:
            selectedMove = self.leftward(direction)
        else:
            selectedMove = self.backward(direction)

        result = self.walk(selectedMove)
        return result, selectedMove
