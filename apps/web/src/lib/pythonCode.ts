// 「つくる (Python)」で書いているコードの保存場所。ブロックから Python に渡すときにも使う。

export const PYTHON_CODE_KEY = 'blockly-chaser.python.code';

export function readPythonCode(): string | null {
  try {
    return localStorage.getItem(PYTHON_CODE_KEY);
  } catch {
    return null;
  }
}

export function writePythonCode(code: string): void {
  try {
    localStorage.setItem(PYTHON_CODE_KEY, code);
  } catch {
    /* 保存できないときは、渡せない */
  }
}
