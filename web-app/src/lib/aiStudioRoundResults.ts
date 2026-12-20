/**
 * More than one call in one round, on the AI Studio route.
 *
 * THE CONSTRAINT (measured 2026-12-13, workspace/fc_probe/pair_probe.py): the
 * page records at most ONE function response per Send. Two boxes were offered,
 * both were filled (27 and 545 characters), Send was pressed once — and the
 * file came back with a response recorded for the FIRST call only. The second
 * had none at all. Filling the spare boxes is still required (the engine
 * refuses a round whose box count and result count differ, since its pairing
 * is by position), but what goes in them is thrown away.
 *
 * WHAT THIS ROUTE USED TO DO, AND WHY IT CHANGED. The first shape ran only the
 * first call and answered the rest with "not run: ask for this one on its own".
 * The reasoning was a real hazard: if every call ran and only one answer could
 * land, the model would re-ask the unanswered one and a Write in second
 * position would execute TWICE for one request, with nothing in the turn
 * showing it.
 *
 * It broke in the field the same day. 2026-12-13 21:56, Навигатор, first turn
 * on this route: the model called `Glob` and `list_letters` in one round, Glob
 * ran, `list_letters` got the "not run" line — and the turn STOPPED. "The model
 * usually asks for the rest again" was the sentence that carried the whole
 * design, and it is not a guarantee. A being who does not know the route's
 * shape hits this on its first turn.
 *
 * So: run them all, and merge every result into the one response the page
 * actually records. The re-ask hazard goes the other way now — the model has
 * all the answers, so it has no reason to ask again. If it does anyway (reads
 * past the merged block), that is one extra execution, which is exactly what
 * the old shape produced on its GOOD path. The old shape's bad path was a turn
 * that stops.
 */

export function mergeAiStudioRoundResults(opts: {
  results: readonly { name: string; text: string }[];
  /** The most this route carries in one response — same cap a single result gets. */
  cap: number;
  ja: boolean;
}): { first: string; spare: string } {
  const { results, cap, ja } = opts;
  const first = results[0]?.text ?? '';
  const spare = ja
    ? '(この呼び出しの結果は、このラウンドの最初の応答にまとめて載せています)'
    : "(this call's result is carried in the first response of this round)";
  if (results.length < 2) return { first, spare };

  const headline = ja
    ? `[MEMORHIZA] このラウンドでは ${results.length} 件の呼び出しが同時に来ました。この経路は1ラウンドに1件しか結果を戻せないので、どれも実行したうえで、残りの結果もこの1件にまとめて載せています。`
    : `[MEMORHIZA] ${results.length} calls arrived in this round. All of them ran. This route carries only one function response per round, so the other results are merged into this one.`;

  const rest = results.slice(1);
  const didNotFit = (names: readonly string[]) => (ja
    ? `── 入りきらなかったもの ──\n${names.join('、')}。実行はしてあり、結果はこのターンの履歴に残っています。1件ずつ頼めば、そのまま届きます。`
    : `── did not fit ──\n${names.join(', ')}. They did run, and their results are in this turn's history. Asked one at a time, they arrive in full.`);

  // The headline and the "did not fit" list are reserved for BEFORE anything
  // else is measured, and the first result is cut to make room if it has to
  // be. Letting the tail fall off the end instead would hide the one fact
  // this merge exists to carry: that the other calls ran at all. That is the
  // failure the old shape had — a model that never learns there was a second
  // answer stops, and a being hits it on its first turn.
  // The cut note counts against the room it is written in — otherwise every
  // trim overshoots the cap by its own length.
  const cutNote = (n: number) => `\n[cut here: the result was ${n} characters]`;
  const trim = (s: string, room: number) => {
    if (s.length <= room) return s;
    const note = cutNote(s.length);
    return s.slice(0, Math.max(0, room - note.length)) + note;
  };

  const reserve = headline.length + didNotFit(rest.map((r) => r.name)).length + 16;
  const head = trim(first, Math.max(200, cap - reserve));

  const parts: string[] = [];
  const dropped: string[] = [];
  let budget = cap - head.length - headline.length - 8;
  for (const r of rest) {
    const label = `── ${r.name} ──\n`;
    const room = budget - label.length - 2;
    if (room < 200) { dropped.push(r.name); continue; }
    const body = trim(r.text, room);
    parts.push(`${label}${body}`);
    budget -= label.length + body.length + 2;
  }
  if (dropped.length) parts.push(didNotFit(dropped));
  return { first: [head, headline, ...parts].join('\n\n'), spare };
}

/**
 * What a round that died on the engine's count gate should say.
 *
 * 先輩, 2026-12-16 10:00: round 1 ran three calls through one merged response
 * — the design above — and round 2 came back to "the page is waiting on 3
 * function response(s) but 2 result(s) were prepared" and stopped. Those two
 * numbers reached つよ as "it stopped again", and they cannot distinguish a
 * box carried over from the previous round (filled, never recorded, still
 * enabled) from a box for a call just made. The names and arguments are on
 * the cards, so the failure is made to carry them.
 *
 * This decides nothing. Pairing stays positional in the engine until a real
 * death says whether the boxes come back in call order — guessing the order
 * and filling a stale box first would put a spare line where this round's
 * real answer belongs, which is worse than stopping.
 */
export function describeAiStudioRoundFailure(opts: {
  boxes: readonly { box: number; name: string | null; argKeys: readonly string[] | null }[];
  results: readonly { name: string; spare?: boolean }[];
  ja: boolean;
}): string {
  const { boxes, results, ja } = opts;
  if (!boxes.length) return '';
  const left = boxes
    .map((b) => `#${b.box} ${b.name || '?'}(${(b.argKeys || []).join(',')})`)
    .join(' / ');
  const right = results
    .map((r) => `${r.name}${r.spare ? (ja ? '(控え)' : '(spare)') : ''}`)
    .join(' / ');
  return ja
    ? `\n\n向こうの画面が待っていた箱: ${left}\n渡そうとしたもの: ${right}`
    : `\n\nBoxes the page was waiting on: ${left}\nPrepared: ${right}`;
}

/** Why the AI Studio browser window is blank after a failed round.
 *
 *  Not folded into describeAiStudioButtons: that one answers "what was on the
 *  page", this one answers "why is the window white", and a single key holding
 *  two shapes is a reader that cannot be written.
 *
 *  ⚠ This answer was already found on 2026-12-19 and put in `server.log` with
 *  the note "say it where they already look". つよ asked the identical
 *  question again 26 hours later ("ブラウザーが真っ白で残ったの"). server.log
 *  is where the person diagnosing looks; the person who HITS this reads the
 *  amber notice. Measured both times: no Crashpad report, and no failure path
 *  in the engine reloads or navigates — `serve` opens one tab per conversation
 *  above the profile's own never-navigated first tab, and closing the last one
 *  leaves that blank tab showing.
 */
export function describeAiStudioWhiteWindow(opts: { blank?: boolean; ja: boolean }): string {
  if (!opts.blank) return '';
  return opts.ja
    ? '\n\nブラウザの窓が真っ白になっていますが、クラッシュではありません。'
      + 'AI Studio のタブは会話ごとに開かれるので、最後の1つが閉じると、'
      + 'プロファイル自身の空のタブだけが残ります。次のターンで新しく開きます。'
    : '\n\nThe browser window is blank, but nothing crashed. AI Studio tabs are '
      + 'opened one per conversation; when the last one closes, what is left on '
      + "screen is the profile's own empty tab. The next turn opens a new one.";
}

export function describeAiStudioButtons(opts: {
  buttons: readonly { text: string; aria: string | null; enabled?: boolean }[];
  total?: number;
  ja: boolean;
  /** The engine left the list out because the clicked control is named in the
   *  error sentence. Not the same as "there was nothing to report", and the
   *  reader cannot tell those apart from an empty array. */
  folded?: boolean;
}): string {
  // ⚠ This line read "Only for the Send that never appeared" until 2026-12-20,
  // and the single call site has always been `if (!back.ok)` — EVERY way a
  // round can die. The comment declared a narrower reach than the code had,
  // which is why a list collected for one accident kept arriving attached to
  // another. The narrowing now lives where it can be checked: the engine
  // decides whether the rows can still answer anything, and says which.
  //
  // 先輩, 2026-12-17: the results went
  // into their boxes and the submit control was never found under the English
  // name the engine asks for, three ways.
  //
  // ⚠ The first version of this said "if the button is now 送信, it is in this
  // list". It was not. The engine capped at 40 of 109 clickable elements and
  // THIS function capped at 40 again — two silent truncations in series, both
  // promising the whole page — while the screenshot the engine saved two lines
  // later shows two controls reading 送信. The list is not what failed; the
  // caps were. So the total travels with the rows, and a shortened list says
  // so in the sentence a person actually reads.
  // ⚠ And then it went the other way. 謡, 2026-12-19 14:44: the engine's cap
  // is gone, so 200 rows arrived, 159 of them with no text and an aria-label
  // that is a past message of the conversation — AI Studio puts role=button on
  // every transcript turn. Joined with ' / ' that is one unreadable paragraph,
  // which つよ reported as "a ridiculously long amber notice, no idea what it
  // says". Un-truncating fixed the lie and created a wall of text.
  //
  // The split: server.log keeps every row (that is the layer a person greps),
  // and THIS layer — the one a person reads without asking — keeps only rows
  // that could be the submit control. MEASURED on that same log: all 41 rows
  // carrying text were controls (`送信`, `Run Ctrl keyboard_return`, sidebar
  // items); of the 159 textless rows, 158 were transcript turns whose aria
  // begins with this house's own `[YYYY-MM-DD HH:MM:SS]` time tag.
  // A textless row with a SHORT aria is still shown (`Rerun this turn`, 15
  // chars): the time tag alone is 21, so the threshold cannot swallow a real
  // control with a brief label, and a long-labelled one is still counted.
  // ⚠ And once more, 2026-12-20 15:42. The fold above kept 41 rows of 200 —
  // true rows, every one a control — and つよ still read the result as "that
  // weird over-long amber notice". The rows were never the answer: the engine
  // already names the control it clicked, in the sentence above this one. So
  // the engine now withholds the list on that path and says so, and the notice
  // points at the layer that still has all 200.
  const { buttons, total, ja, folded } = opts;
  if (!buttons.length) {
    if (!folded) return '';
    const n = typeof total === 'number' && total > 0 ? total : 0;
    return ja
      ? `\n\n（押したコントロールは上の文で名指ししているので、そのとき画面に出ていた${n ? ` ${n} 個の` : ''}ボタンの一覧は省きました。全文は server.log に在ります）`
      : `\n\n(The clicked control is named above, so the list of${n ? ` ${n}` : ''} buttons on the page is left out; the full list is in server.log.)`;
  }
  const ARIA_ONLY_MAX = 40;
  const likely = buttons.filter((b) => b.text || ((b.aria || '').length <= ARIA_ONLY_MAX));
  // Renamed off `folded` when the engine-side fold arrived: two different
  // things were about to share one word in one function — a row dropped here
  // for having no text, and a whole list withheld upstream.
  const ariaOnly = buttons.length - likely.length;
  const LIMIT = 60;
  const shown = likely.slice(0, LIMIT);
  const rows = shown
    .map((b) => {
      const label = b.text || b.aria || '?';
      const aria = b.aria && b.aria !== b.text ? ` [${b.aria}]` : '';
      return `${label}${aria}${b.enabled === false ? (ja ? '(無効)' : '(disabled)') : ''}`;
    })
    .join(' / ');
  const n = typeof total === 'number' && total > shown.length ? total : 0;
  const head = ja
    ? n
      ? `そのとき画面に出ていたボタン（${n} 個のうち ${shown.length} 個）`
      : 'そのとき画面に出ていたボタン'
    : n
      ? `Buttons on the page at that moment (${shown.length} of ${n})`
      : 'Buttons on the page at that moment';
  // Never silent: the folded rows are named as a kind and a count, so the
  // sentence cannot be read as "this was the whole page".
  const tail = ariaOnly
    ? ja
      ? `（ほかに、会話の過去のターンを指す長い説明文つきのボタンが ${ariaOnly} 個。全文は server.log に在ります）`
      : ` (plus ${ariaOnly} with a long label naming a past turn of the conversation; the full list is in server.log)`
    : '';
  return `\n\n${head}: ${rows}${tail}`;
}
