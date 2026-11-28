// HTTP の共通の部品 (ルーターで共有する)。

import { createHash, timingSafeEqual } from 'node:crypto';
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

const digest = (v: string): Buffer => createHash('sha256').update(v).digest();

/** 合言葉 (Authorization: Bearer ...) の確認。長さの違いで時間が変わらないよう、ハッシュどうしを比べる */
export function bearer(token: string) {
  const expected = digest(`Bearer ${token}`);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!timingSafeEqual(digest(req.headers.authorization ?? ''), expected)) return void res.status(401).json({ ok: false });
    next();
  };
}
