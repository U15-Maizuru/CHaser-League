import { Banner } from './Card';

/** 操作の結果 (useAction の error・message) を出す */
export function ActionMessages({ error, message }: { error: string | null; message: string | null }) {
  return (
    <>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {message ? <Banner>{message}</Banner> : null}
    </>
  );
}
