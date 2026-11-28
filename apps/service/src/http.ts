// HTTP の共通の部品 (ルーターで共有する)。

import type { NextFunction, Request, Response } from 'express';
import { UserError } from './errors.js';

export type Handler = (req: Request, res: Response) => void;

/** UserError を、その状態コードの JSON にする */
export function handle(fn: Handler): Handler {
  return (req, res) => {
    try {
      fn(req, res);
    } catch (e) {
      if (e instanceof UserError) return void res.status(e.status).json({ ok: false, error: e.message });
      throw e;
    }
  };
}

/**
 * 書き換えを伴う要求は JSON だけを受け付ける。クッキーは SameSite=Lax なので、ほかのサイトのフォームからは
 * 送られず、JSON の要求はほかのサイトからは (CORS の許可がないので) 送れない。これでなりすましの要求を防ぐ。
 */
export function requireJson(req: Request, res: Response, next: NextFunction): void {
  if (!req.is('application/json')) return void res.status(415).json({ ok: false, error: 'JSON で送ってください' });
  next();
}
