// パスキーの保存場所の名前 (主催者の画面の一覧に出す)。
// 登録の答えに入る AAGUID (鍵の種類の ID) から引く。表は、主なものだけを
// passkeydeveloper/passkey-authenticator-aaguids (aaguid.json) から写した。
// 表にないもの・すべて 0 のもの (ブラウザが隠したとき) は null (名前は出さない)。

const KINDS: Record<string, string> = {
  '08987058-cadc-4b81-b6e1-30de50dcbe96': 'Windows Hello',
  '9ddd1817-af5a-4672-a2b9-3e3dd95000a9': 'Windows Hello',
  '6028b017-b1d4-4c02-b4b3-afcdafc96bb2': 'Windows Hello',
  'ea9b8d66-4d01-1d21-3ce4-b6b48cb575d4': 'Google パスワード マネージャー',
  'adce0002-35bc-c60a-648b-0b25f1f05503': 'Chrome (Mac)',
  '771b48fd-d3d4-4f74-9232-fc157ab0507a': 'Edge (Mac)',
  'd3452668-01fd-4c12-926c-83a4204853aa': 'Microsoft パスワード マネージャー',
  'fbfc3007-154e-4ecc-8c0b-6e020557d7bd': 'Apple のパスワード (iCloud キーチェーン)',
  'dd4ec289-e01d-41c9-bb89-70fa845d4bf2': 'Apple のパスワード (iCloud キーチェーン)',
  '53414d53-554e-4700-0000-000000000000': 'Samsung Pass',
  'bada5566-a7aa-401f-bd96-45619a55120d': '1Password',
  'd548826e-79b4-db40-a3d8-11116f7e8349': 'Bitwarden',
};

/** AAGUID から、保存場所の名前を引く。わからなければ null */
export function passkeyKindOf(aaguid: string | undefined): string | null {
  if (!aaguid) return null;
  return KINDS[aaguid.toLowerCase()] ?? null;
}
