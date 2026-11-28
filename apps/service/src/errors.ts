/** 利用者に、そのまま見せてよい失敗 (HTTP の状態コードつき)。http.ts の handle が、この状態コードの JSON にする */
export class UserError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}
