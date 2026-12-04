import { describe, expect, it } from 'vitest';
import { suspectTextLayer } from '../src/main/forensics/textlayer';

const prose =
  'The Court finds that the defendant was provided with notice of the hearing and that the State has met its burden. ' +
  "The witness testified that she didn't see the vehicle until the officer's lights came on, and the report was filed " +
  'at 10:30 a.m. on the following day. Counsel for the petitioner requested a continuance, which the Court denied after ' +
  'considering the evaluation and the services offered under section 3(a) of the order. The parties agreed to meet again at nine o’clock.';

/** Several paragraphs of clean prose, about 100 words each. */
const clean = (paragraphs = 3) => Array.from({ length: paragraphs }, () => prose).join('\n\n');

describe('text layer of a scanned page', () => {
  it('trusts clean legal prose', () => {
    const r = suspectTextLayer(clean());
    expect(r.suspect).toBe(false);
    expect(r.reasons).toEqual([]);
    expect(r.score).toBeLessThan(0.2);
  });

  it('trusts an empty page and a page of only numbers and marks', () => {
    expect(suspectTextLayer('').suspect).toBe(false);
    expect(suspectTextLayer('   \n\n').score).toBe(0);
    const table = Array.from(
      { length: 30 },
      (_, i) => `${i + 1}  $${(i * 137.5).toFixed(2)}  ${i * 3}%  12/${(i % 28) + 1}/2019`,
    ).join('\n');
    expect(suspectTextLayer(table).suspect).toBe(false);
  });

  it('flags the garbled examples from an old scan at the density of one', () => {
    const garbled =
      "The Court granted ttie motion ancl the petitioner requestecl a hearing. Reason oflnsanity was raised by Sel'vices staff. " +
      "Conections were made on June2017 and again on October 20 I 7 by monicawala0 l@gmail.com at 'IO0 North Senate Avenue. " +
      'The order was court￾mandated for the evaluation of the defendant by a doctor of the hospital in the county. ' +
      'Notice was sent to the parties and the matter was set for review in the court on the date given above in the order.';
    const r = suspectTextLayer(garbled);
    expect(r.suspect).toBe(true);
    expect(r.score).toBeGreaterThanOrEqual(0.5);
    expect(r.reasons).toContain('1 character that is not text');
    expect(r.reasons.some((x) => /mix letters and digits/.test(x))).toBe(true);
    expect(r.reasons.some((x) => /scanning mistakes/.test(x))).toBe(true);
  });

  it('flags prose where several words per hundred are misread, with no odd characters', () => {
    const words = clean(1).split(' ');
    words[3] = 'ttie';
    words[20] = 'ancl';
    words[40] = 'requestecl';
    words[60] = "Sel'vices";
    words[80] = 'June2017';
    const r = suspectTextLayer(words.join(' '));
    expect(r.suspect).toBe(true);
    expect(r.reasons.length).toBeGreaterThan(0);
  });

  it('leaves one or two errors in 300 clean words alone', () => {
    const words = clean(3).split(/ /);
    words[5] = 'ttie';
    words[150] = "Sel'vices";
    const r = suspectTextLayer(words.join(' '));
    expect(r.suspect).toBe(false);
    expect(r.reasons).toEqual([]);
  });

  it('leaves three errors in 300 clean words alone', () => {
    const words = clean(3).split(/ /);
    words[5] = 'ttie';
    words[100] = "Sel'vices";
    words[200] = 'ancl';
    expect(suspectTextLayer(words.join(' ')).suspect).toBe(false);
  });

  it('does not condemn a short clean page for one odd word', () => {
    expect(suspectTextLayer('Page 3 of 9. Statement of ttie witness, signed in court.').suspect).toBe(false);
    expect(suspectTextLayer('Exhibit June2017').suspect).toBe(false);
  });

  it('flags a short page that is mostly garbage', () => {
    expect(suspectTextLayer("ttie ancl requestecl oflhe Sel'vices June2017 wltness").suspect).toBe(true);
  });
});

describe('characters that are not text', () => {
  it('flags a single noncharacter in an otherwise clean long page', () => {
    for (const bad of ['￾', '￿', '�', '﷐', '', '\u0001', '\u0000']) {
      const r = suspectTextLayer(`${clean()} court${bad}mandated`);
      expect(r.suspect, JSON.stringify(bad)).toBe(true);
      expect(r.reasons[0]).toBe('1 character that is not text');
    }
  });

  it('flags noncharacters outside the first plane', () => {
    expect(suspectTextLayer(`${clean()} \u{1FFFE}`).suspect).toBe(true);
    expect(suspectTextLayer(`${clean()} \u{F0000}`).suspect).toBe(true);
  });

  it('counts them in the reason and scores more of them higher', () => {
    const one = suspectTextLayer(`${clean()} ￾`);
    const four = suspectTextLayer(`${clean()} ￾￾￾￾`);
    expect(four.reasons[0]).toBe('4 characters that are not text');
    expect(four.score).toBeGreaterThan(one.score);
    expect(suspectTextLayer(`${clean()} ${'�'.repeat(12)}`).score).toBe(1);
  });

  it('allows tabs, new lines, carriage returns, and ordinary accents and symbols', () => {
    const r = suspectTextLayer(`${clean()}\r\n\tcafé “quoted” — § 3 © 2019 • item`);
    expect(r.suspect).toBe(false);
  });
});

describe('letters mixed with digits', () => {
  const withOnce = (token: string, times = 5) => {
    const words = clean(1).split(' ');
    for (let i = 0; i < times; i++) words[8 + i * 15] = token;
    return suspectTextLayer(words.join(' '));
  };

  it('flags run-together months and years, names ending in a digit, and look-alike letters', () => {
    for (const token of ['June2017', 'monicawala0', 'IO0', "'IO0", 'Octoberl7']) {
      expect(withOnce(token).suspect, token).toBe(true);
    }
  });

  it('flags a year split by a stray capital I', () => {
    const r = suspectTextLayer(`${clean(1)} October 20 I 7. May 3 I 9. June 1 l 8.`);
    expect(r.suspect).toBe(true);
    expect(r.reasons.some((x) => /mix letters and digits/.test(x))).toBe(true);
  });

  it('does not count ordinals, case numbers, Bates numbers, and markers', () => {
    const legit = [
      '1st',
      '2nd',
      '23rd',
      '49D01-1707-F1-012345',
      '49D01-1707-F1-012345,',
      'ABC000123',
      'ABC000123-ABC000140',
      'DOC_0001234',
      'D13S317',
      'D8S1179',
      'D2S1338',
      'TH01',
      'vWA',
      'TPOX',
      'CSF1PO',
      'COVID19',
      'H1N1',
    ];
    for (const token of legit) expect(withOnce(token, 8).suspect, token).toBe(false);
  });

  it('does not count emails, web addresses, money, dates, times, hashes, and section numbers', () => {
    const legit = [
      'monica.wala01@gmail.com',
      'jsmith2@example.org',
      'https://www.example.com/case2017/doc3',
      'www.in.gov/courts2',
      '$1,250.00',
      '10/12/2017',
      '2017-06-01',
      '10:30AM',
      '5pm',
      '3(a)',
      '12(b)(6)',
      '§ 3(a)(1)',
      'd41d8cd98f00b204e9800998ecf8427e',
      '0x7FFF',
      '5mg',
      'A1',
      'Q3',
    ];
    for (const token of legit) expect(withOnce(token, 8).suspect, token).toBe(false);
  });

  it('does not take a clean transcript page with line numbers for garbage', () => {
    const page = Array.from(
      { length: 25 },
      (_, i) =>
        `${String(i + 1).padStart(2)}  Q. And then what did you do on the 5th of June after the call? A. I went home, sir.`,
    ).join('\n');
    expect(suspectTextLayer(page).suspect).toBe(false);
  });

  it('does not take a DNA report paragraph with marker names for garbage', () => {
    const text =
      'The profile was developed at the loci D3S1358, vWA, FGA, D8S1179, D21S11, D18S51, D5S818, D13S317, D7S820, ' +
      'D16S539, TH01, TPOX, CSF1PO, and D2S1338, and the amelogenin marker. The major contributor is male. ' +
      'The mixture was interpreted under the laboratory protocol and the report was issued on 06/01/2017 by the analyst. ' +
      'Case 49D01-1707-F1-012345, item 12B, exhibit ABC000123.';
    expect(suspectTextLayer(text).suspect).toBe(false);
  });

  it('does not take an email with addresses and web addresses for garbage', () => {
    const text =
      'From: monica.wala01@gmail.com To: clerk@courts.in.gov Subject: Hearing on 10/12/2017 at 9:30 AM. ' +
      'Please see https://www.in.gov/courts/rules/2017 and www.example.com/forms/c3 for the filing. ' +
      'Call 317-555-0142 with questions. Thank you for your help with the filing of the motion and the notice. ' +
      'Regards, Monica Wala, 100 North Senate Avenue, Indianapolis, IN 46204.';
    expect(suspectTextLayer(text).suspect).toBe(false);
  });
});

describe('over-long and vowel-less words', () => {
  const sprinkle = (token: string, times = 5) => {
    const words = clean(1).split(' ');
    for (let i = 0; i < times; i++) words[8 + i * 15] = token;
    return suspectTextLayer(words.join(' '));
  };

  it('flags words run together past 25 letters', () => {
    const r = sprinkle('thedefendantwasprovidedwithnoticeofthehearing');
    expect(r.suspect).toBe(true);
    expect(r.reasons.some((x) => /run together/.test(x))).toBe(true);
  });

  it('does not flag long web addresses, emails, or hyphenated compounds', () => {
    for (const token of [
      'https://www.averyveryverylongdomainnamefortestingpurposes.com/page',
      'averyveryverylonglocalpartforanemailaddress@example.com',
      'well-known-and-long-established-and-recognized',
    ]) {
      expect(sprinkle(token, 8).suspect, token).toBe(false);
    }
  });

  it('flags words of four or more letters with no vowel', () => {
    const r = sprinkle('prtnr');
    expect(r.suspect).toBe(true);
    expect(r.reasons.some((x) => /no vowels/.test(x))).toBe(true);
  });

  it('does not flag all-caps abbreviations, short words, or words with y for a vowel', () => {
    for (const token of ['NCSBN', 'FBI', 'Mr.', 'hmm', 'rhythm', 'Lynch', 'NHTSB', 'vWA']) {
      expect(sprinkle(token, 8).suspect, token).toBe(false);
    }
  });
});

describe('apostrophes and stray punctuation inside words', () => {
  const sprinkle = (token: string, times = 5) => {
    const words = clean(1).split(' ');
    for (let i = 0; i < times; i++) words[8 + i * 15] = token;
    return suspectTextLayer(words.join(' '));
  };

  it('flags an apostrophe in the middle of a word', () => {
    const r = sprinkle("Sel'vices");
    expect(r.suspect).toBe(true);
    expect(r.reasons.some((x) => /stray punctuation/.test(x))).toBe(true);
  });

  it('flags a bar or star in the middle of lowercase letters', () => {
    expect(sprinkle('t|e').suspect).toBe(true);
    expect(sprinkle('serv*ces').suspect).toBe(true);
  });

  it('does not flag contractions, possessives, and names', () => {
    for (const token of [
      "don't",
      "State's",
      "o'clock",
      "wouldn't",
      "they're",
      "I've",
      'O’Brien',
      "D'Angelo",
      "ma'am",
      "y'all",
      "Defendants'",
      "can't",
    ]) {
      expect(sprinkle(token, 10).suspect, token).toBe(false);
    }
  });
});

describe('telltale scanning mistakes', () => {
  it('counts "ttie", "tlie", "ancl", and words ending in "ecl"', () => {
    const words = clean(1).split(' ');
    words.splice(10, 0, 'ttie', 'tlie', 'ancl', 'continuecl', 'oflnsanity');
    const r = suspectTextLayer(words.join(' '));
    expect(r.suspect).toBe(true);
    expect(r.reasons.some((x) => /scanning mistakes/.test(x))).toBe(true);
  });

  it('does not count real words that look close', () => {
    const text = `${clean(1)} the tie, tile, and clue, on the Ancel, spectacle, and oracle and offal.`;
    expect(suspectTextLayer(text).suspect).toBe(false);
  });
});

describe('scores', () => {
  it('stay between 0 and 1 and are 0 for clean prose with nothing odd', () => {
    const s = suspectTextLayer(clean(1));
    expect(s.score).toBe(0);
    const bad = suspectTextLayer('ttie ancl requestecl ￾￾￾￾￾￾￾');
    expect(bad.score).toBeLessThanOrEqual(1);
    expect(bad.score).toBeGreaterThanOrEqual(0.5);
  });

  it('give no reasons when not suspect', () => {
    const words = clean(3).split(' ');
    words[4] = 'ttie';
    expect(suspectTextLayer(words.join(' ')).reasons).toEqual([]);
  });

  it('are the same each time for the same text', () => {
    const text = `${clean(1)} June2017 ttie ancl ￾`;
    expect(suspectTextLayer(text)).toEqual(suspectTextLayer(text));
  });
});
