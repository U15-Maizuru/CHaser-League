# 提出された Python プログラムを、書き換えずに動かすための起動役。
#
# 使い方: python launcher.py <作業ディレクトリ> <提出されたファイル> [提出されたプログラムに渡す引数...]
#   作業ディレクトリには lib/pyCHaser.py (このリーグ用の互換ライブラリ) が入っている。
#
# やること:
#  1. 審判との通信路を、print() が使う標準出力とは別に確保する。
#     (本物の pyCHaser は TCP で通信するので、提出した人は print() で自由にデバッグ出力できる。それを壊さないため)
#  2. 標準入力を空にして、提出されたプログラムの input() が通信路を読んでしまわないようにする。
#  3. 提出されたファイルを `__main__` として実行する (`python bot.py -p 2009 -n name -i localhost` と同じ)。

import os
import runpy
import sys
import types


def open_channel():
    # 通信用に、標準入出力のファイルディスクリプタを複製してから、元の方を差し替える
    proto_out = os.fdopen(os.dup(1), "w", encoding="utf-8", newline="\n", buffering=1)
    proto_in = os.fdopen(os.dup(0), "r", encoding="utf-8", newline="\n")
    os.dup2(2, 1)  # 以降の print() は標準エラーへ (ドライバが読み捨てて、ログとして保存する)
    # パイプ越しだと出力がまとめて溜まり、強制終了されたときに失われるので、行ごとに出す
    # (write_through だけでは下のバイト列の層に溜まったまま。line_buffering で改行のたびに書き出す)
    try:
        sys.stdout.reconfigure(line_buffering=True, write_through=True)
        sys.stderr.reconfigure(line_buffering=True, write_through=True)
    except Exception:
        pass
    devnull = os.open(os.devnull, os.O_RDONLY)
    os.dup2(devnull, 0)  # 提出されたプログラムの input() は、すぐ EOF になる

    channel = types.ModuleType("__league_channel__")

    def send_line(text):
        proto_out.write(text + "\n")
        proto_out.flush()

    def read_line():
        line = proto_in.readline()
        if line == "":
            return None
        return line.rstrip("\r\n")

    channel.send_line = send_line
    channel.read_line = read_line
    sys.modules["__league_channel__"] = channel


def main():
    if len(sys.argv) < 3:
        sys.stderr.write("usage: launcher.py <workdir> <script> [args...]\n")
        os._exit(2)
    workdir, script = sys.argv[1], sys.argv[2]
    open_channel()
    # -I (隔離モード) で起動されると、作業ディレクトリは sys.path に入らないので、ここで追加する
    sys.path.insert(0, workdir)
    sys.argv = [script] + sys.argv[3:]
    runpy.run_path(script, run_name="__main__")


if __name__ == "__main__":
    main()
