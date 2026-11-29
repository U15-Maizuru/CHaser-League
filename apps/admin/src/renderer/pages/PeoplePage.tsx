import { PageHead } from '../components/Card';
import { PeopleList } from './PeopleList';

/** 参加者: コードを発行した人と、プログラムを出した人を、1 人 1 行で。探して、その場で操作する */
export function PeoplePage({ serverUrl, jumpGroup, onJumpHandled }: { serverUrl: string; jumpGroup: number | null; onJumpHandled: () => void }) {
  return (
    <section>
      <PageHead title="参加者" />
      <PeopleList serverUrl={serverUrl} jumpGroup={jumpGroup} onJumpHandled={onJumpHandled} />
    </section>
  );
}
