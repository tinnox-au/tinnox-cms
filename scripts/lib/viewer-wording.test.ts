// The Viewer walk's rules (adoption plan section 4.5 item 6, SCR-18 to SCR-20): which sentences
// count as an instruction, which controls a Viewer may use, and the verdict on one walk step.
import { describe, expect, it } from 'vitest';
import {
  CONTROL_WORDS,
  INSTRUCTION_WORDS,
  controlWord,
  instructionWord,
  instructionsIn,
  judgeViewerStep,
  sentencesOf,
  type AllowedControl,
  type AllowedWording,
  type PageControl,
  type ViewerRules,
} from './viewer-wording.ts';

const LIST = 'THE_LIST';
const CONTROLS = 'THE_CONTROLS';

/** The walk's rules with the lists given, named LIST and CONTROLS in failures. */
function rules<Step extends string>(
  wording: readonly AllowedWording<Step>[] = [],
  controls: readonly AllowedControl<Step>[] = [],
): ViewerRules<Step> {
  return { wording, wordingList: LIST, controls, controlsList: CONTROLS };
}

describe('sentencesOf', () => {
  it('splits a block after a full stop, question or exclamation mark and folds white space', () => {
    expect(
      sentencesOf('  Folders group files.\n Create one   there?  Yes! 4.5:1 reads well '),
    ).toEqual(['Folders group files.', 'Create one there?', 'Yes!', '4.5:1 reads well']);
  });
});

describe('instructionWord', () => {
  it('finds the cases that were real (SCR-18 to SCR-20)', () => {
    expect(instructionWord('Choose colours with more contrast; 4.5:1 or more reads well.')).toBe(
      'Choose',
    );
    expect(instructionWord('Fix the file and upload it again.')).toBe('Fix');
    expect(instructionWord('Re-encode the video as H.264 and upload it again.')).toBe('Re-encode');
    expect(instructionWord('Pair a player with this screen to send it content.')).toBe('Pair');
    expect(instructionWord('Add a screen to get started.')).toBe('Add');
  });

  it('skips leading quotes and bullets', () => {
    expect(instructionWord('“Delete this playlist?”')).toBe('Delete');
    expect(instructionWord('• Edit the schedule')).toBe('Edit');
  });

  it('leaves facts that only contain the word', () => {
    // A column heading, a sentence where the word is not first, an audit action, a status.
    expect(instructionWord('Added')).toBeNull();
    expect(instructionWord('An editor adds tags.')).toBeNull();
    expect(instructionWord('playlist.delete')).toBeNull();
    expect(instructionWord('Pushed to 2 screens')).toBeNull();
    expect(instructionWord('Nothing changes on a screen until an editor pushes.')).toBeNull();
    // Verbs a Viewer can follow are not instructions it cannot follow.
    expect(instructionWord('Open playlist')).toBeNull();
    expect(
      instructionWord('Ask the Owner or an Admin of your organisation if you need this.'),
    ).toBeNull();
  });

  it('matches whole words with their capital only', () => {
    expect(instructionWord('add a screen')).toBeNull();
    expect(instructionWord('Settings')).toBeNull();
    expect(instructionWord('Set hours per screen.')).toBe('Set');
  });
});

describe('the rule data', () => {
  it('lists each instruction word once, capitalised, as one word', () => {
    expect(new Set(INSTRUCTION_WORDS).size).toBe(INSTRUCTION_WORDS.length);
    for (const word of INSTRUCTION_WORDS) expect(word).toMatch(/^[A-Z][a-z]+(?:-[a-z]+)?$/);
  });

  it('checks control names for every instruction word, "New" and the layout editor verbs', () => {
    expect(CONTROL_WORDS).toEqual([
      ...INSTRUCTION_WORDS,
      'New',
      'Split',
      'Undo',
      'Redo',
      'Make',
      'Fill',
      'Swap',
    ]);
  });
});

describe('controlWord', () => {
  it('finds a create button the instruction words miss: "New playlist", "New tag"', () => {
    expect(controlWord('New playlist')).toBe('New');
    expect(controlWord('New tag')).toBe('New');
    expect(controlWord('Add media')).toBe('Add');
    expect(controlWord('Newest first')).toBeNull();
    expect(controlWord('Open playlist')).toBeNull();
  });

  it('leaves "New" out of the sentence check, where it is mostly a fact', () => {
    expect(instructionWord('New screens get these hours.')).toBeNull();
  });
});

describe('instructionsIn', () => {
  it('returns each instruction sentence of every block, in order', () => {
    expect(
      instructionsIn(['Tags', 'No folders yet', 'Folders group files. Create one there.', 'Push']),
    ).toEqual([
      { word: 'Create', sentence: 'Create one there.' },
      { word: 'Push', sentence: 'Push' },
    ]);
  });
});

describe('judgeViewerStep', () => {
  const field = (name: string): PageControl => ({ kind: 'field', role: 'searchbox', name });
  const action = (name: string): PageControl => ({ kind: 'action', role: 'button', name });

  it('passes a page of facts and read controls', () => {
    expect(
      judgeViewerStep(
        '/media',
        ['All media', 'You can view this file. Editors make changes.'],
        [field('Search media'), field('Per page'), action('Refresh'), action('Open playlist')],
        rules<'/media'>(
          [],
          [
            { at: ['/media'], name: /^Search\b/, reason: 'Narrows the rows.' },
            { at: ['/media'], name: /^Per page$/, reason: 'Rows per page.' },
          ],
        ),
      ),
    ).toEqual([]);
  });

  it('names the step and the sentence of an instruction, and says what to do', () => {
    const [line, ...rest] = judgeViewerStep(
      '/settings/tags',
      ['Folders group files in the media library. Create one there with New folder.'],
      [],
      rules(),
    );
    expect(rest).toEqual([]);
    expect(line).toContain('/settings/tags: "Create one there with New folder."');
    expect(line).toContain('keep the fact and drop the instruction');
    expect(line).toContain(LIST);
  });

  it('accepts a listed sentence on its step only', () => {
    const allowed: AllowedWording<'/screens/:id' | '/playlists/:id'>[] = [
      { at: '/screens/:id', text: 'Push state', reason: 'A noun phrase.' },
    ];
    expect(judgeViewerStep('/screens/:id', ['Push state'], [], rules(allowed))).toEqual([]);
    expect(judgeViewerStep('/playlists/:id', ['Push state'], [], rules(allowed))).toHaveLength(1);
  });

  it('fails an accepted sentence the page no longer shows, so the entry leaves the list', () => {
    const allowed: AllowedWording<'/screens/:id'>[] = [
      { at: '/screens/:id', text: 'Push state', reason: 'A noun phrase.' },
    ];
    expect(judgeViewerStep('/screens/:id', ['Status'], [], rules(allowed))).toEqual([
      `${LIST} accepts "Push state" on "/screens/:id", which the page no longer shows: remove the entry`,
    ]);
  });

  it('fails an enabled action named by an instruction once, not again as text', () => {
    const report = judgeViewerStep('/media', ['Add media'], [action('Add media')], rules());
    expect(report).toHaveLength(1);
    expect(report[0]).toContain('the button "Add media" is enabled for the Viewer');
    expect(report[0]).toContain('useCan(');
  });

  it('fails an enabled "New …" create button, which the sentence check does not see', () => {
    const report = judgeViewerStep(
      '/playlists',
      ['New playlist'],
      [action('New playlist')],
      rules(),
    );
    expect(report).toHaveLength(1);
    expect(report[0]).toContain('the button "New playlist" is enabled for the Viewer');
    expect(report[0]).toContain('("New")');
  });

  it('fails a field the Viewer could change, unless it only changes what the page shows', () => {
    const report = judgeViewerStep(
      '/playlists/:id',
      [],
      [{ kind: 'field', role: 'text field', name: 'Playlist name' }, field('Search playlists')],
      rules<'/playlists/:id'>(
        [],
        [{ at: ['/playlists/:id'], name: /^Search\b/, reason: 'Narrows the rows.' }],
      ),
    );
    expect(report).toHaveLength(1);
    expect(report[0]).toContain('the text field "Playlist name" can be changed by the Viewer');
    expect(report[0]).toContain(`list its name for "/playlists/:id" in ${CONTROLS}`);
  });

  it('accepts a listed field on the steps its entry names only', () => {
    const controls: AllowedControl<'/apps' | '/apps/:id'>[] = [
      { at: ['/apps'], name: /^Type$/, reason: 'The Apps page filter by app type.' },
    ];
    // The app-type radio group of the create dialog is also named "Type": not a filter.
    const typeGroup: PageControl = { kind: 'field', role: 'radio field', name: 'Type' };
    expect(judgeViewerStep('/apps', [], [typeGroup], rules([], controls))).toEqual([]);
    expect(judgeViewerStep('/apps/:id', [], [typeGroup], rules([], controls))).toHaveLength(1);
  });
});
