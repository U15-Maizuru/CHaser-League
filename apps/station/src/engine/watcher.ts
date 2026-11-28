// 保守プログラムの、子プロセス用の入口。プロキシの差し込みを先に読み込んでから、本体を動かす。
import './proxy.js';
import '../../../watcher/src/index.js';
