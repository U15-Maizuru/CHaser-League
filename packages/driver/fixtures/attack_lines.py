# 応答を待たずに、命令コードを大量に送り続ける (ドライバのメモリを食わせる攻撃)。
# 普通の pyCHaser では起きないが、通信路のモジュールを直接使えば送れてしまう
import __league_channel__ as ch

def main():
    for _ in range(5000000):
        ch.send_line("gr")

if __name__ == "__main__":
    main()
