# ブラウザ (Pyodide の Web Worker) や、テスト用の CPython から、生徒のコードを1歩ずつ動かすための窓口。
# transformer.py を先に読み込んでから、この内容を読み込む。
#
# 生徒のコードは「行動を呼ぶたびに2文字の命令コード (gr/wu/ll/sd/pr など) を yield するジェネレータ」に
# 変換される。呼び出し側 (JavaScript) はジェネレータを1歩ずつ進め、命令コードを実際のゲームの操作に対応づけ、
# その結果 (周辺の9マス) を次の send() で返す。
#
# モード:
#   net      対戦・練習用。生徒は main(port, name, host) と while True: を書く (pyCHaser と同じ)。
#            1ターン分 (while True の中身) ごとに newTurn → step を繰り返す。
#   tutorial チュートリアル用。生徒はトップレベルに walk(Up) などを直接書く。1回だけ最後まで動かす。
#
# step の戻り値は JSON 文字列:
#   [False, "<命令コード>"]                     行動を1つ要求した
#   [True, {"continue": True | False}]          (net) 1ターン終わった。True なら次のターンへ
#   [True, {"finished": True}]                  (tutorial) 最後まで終わった
#   [True, {"error": "<メッセージ>"}]           実行時エラー
import json as _json
import sys as _sys
import traceback as _traceback

_host = {'mode': None, 'main': None, 'gen': None}


def _dump(payload):
    return _json.dumps(payload, ensure_ascii=False)


def host_load(mode, source_code, lib_source=None, initial_map_info_json=None):
    """生徒のコードを変換して読み込む。戻り値: JSON {"ok": true} または {"ok": false, "message": "..."}"""
    _host['mode'] = mode
    _host['main'] = None
    _host['gen'] = None
    if mode == 'tutorial':
        return tutorial_load(source_code, lib_source, initial_map_info_json)

    # net: lib/pyCHaser.py は呼び出し側が置いておく。前回の読み込みを捨てて入れ直す
    _sys.modules.pop('lib.pyCHaser', None)
    _sys.modules.pop('lib', None)
    try:
        transformed = transform_code_net(source_code)
        namespace = {'__name__': '__chaser_player__'}
        exec(compile(transformed, '<player>', 'exec'), namespace)
        if 'main' not in namespace:
            return _dump({'ok': False, 'message': 'main(port, name, host) という関数が見つかりません'})
        _host['main'] = namespace['main']()
    except SyntaxError as exc:
        return _dump({'ok': False, 'message': format_tutorial_error(exc)})
    except Exception as exc:
        return _dump({'ok': False, 'message': format_tutorial_error(exc)})
    return _dump({'ok': True})


def host_new_turn():
    if _host['mode'] == 'tutorial':
        tutorial_new_turn()
    else:
        # main() が do_turn を返さなかった (while True: が無い) ときは、何もせず終わる
        _host['gen'] = _host['main']() if callable(_host['main']) else None


def host_step(value_json):
    value = _json.loads(value_json) if value_json is not None else None
    if _host['mode'] == 'tutorial':
        return tutorial_step(value)
    gen = _host['gen']
    if gen is None:
        return _dump([True, {'continue': False}])
    try:
        code = gen.send(value)
    except StopIteration as stop:
        _host['gen'] = None
        return _dump([True, {'continue': bool(stop.value)}])
    except Exception as exc:
        _host['gen'] = None
        return _dump([True, {'error': format_tutorial_error(exc)}])
    return _dump([False, code])
