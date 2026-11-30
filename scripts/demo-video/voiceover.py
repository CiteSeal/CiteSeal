"""Add a narrator and a music bed to the cut walkthrough.

Usage: python3 voiceover.py IN.mp4 OUT.mp4 [WORK_DIR]
Needs ATLAS_CLOUD_KEY in the repository's .env. Speech is MiniMax speech-2.6-hd and music is MiniMax music-3.0,
both through Atlas Cloud (https://www.atlascloud.ai/docs/models/audio). Generated audio is kept in WORK_DIR (default:
beside OUT) and reused, so only changed lines are made again; delete a file there to remake it.

Each line starts at a time in the cut video (see the caption times edit.py produces) and must end before the next
one. The script stops if a line runs over, so a change of wording or of the cut is noticed.
"""
import hashlib, json, os, subprocess, sys, time, urllib.error, urllib.request

VOICE = 'English_compelling_lady1'
MUSIC_PROMPT = ('Calm, modern instrumental underscore for a software product walkthrough. Soft piano, warm pads, light '
                'pulsing synth, gentle steady rhythm, no drum hits, no vocals. Unobtrusive, focused, trustworthy, slowly building.')
# (start in seconds, text). A line must end before the next one starts.
LINES = [
    (0.6, "CiteSeal has an AI read your documents and record findings, with every quote checked against the page."),
    (7.6, "First, connect an AI model. Every call to it is logged."),
    (12.0, "Create a project and describe the matter. The assistant is given that description in every session."),
    (20.4, "Point it at a folder: here, the 2019 opinion and both expert reports. Nothing is uploaded or changed."),
    (29.2, "Start a session and ask a question: where do the experts disagree, and which side did the court credit?"),
    (44.9, "Before it reads, it asks what you want. Then it reads, searches and records findings, shown here sped up."),
    (57.3, "Every step it took is listed, then its answer."),
    (62.3, "Findings stay proposed until a person confirms them. Every quote was checked word for word against the stored page."),
    (71.6, "Click a citation to open the document at that passage, with the assistant's highlights beside it."),
    (83.3, "Confirm it once you've checked it."),
    (87.0, "Every document is fingerprinted, and every read is recorded. The audit log is hash-chained, so a later change would show."),
    (101.4, "Finally, export a sealed PDF report: the findings, the documents and their fingerprints, the models used, and the full audit trail."),
]

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
src, out = sys.argv[1], sys.argv[2]
work = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(out)), 'voiceover')
os.makedirs(work, exist_ok=True)

env = dict(l.split('=', 1) for l in open(os.path.join(ROOT, '.env')).read().splitlines() if '=' in l and not l.lstrip().startswith('#'))
KEY = env['ATLAS_CLOUD_KEY'].strip().strip('"').strip("'")
API = 'https://api.atlascloud.ai/api/v1/model'
HEAD = {'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json', 'User-Agent': 'citeseal-demo/1.0'}


def call(url, body=None):
    req = urllib.request.Request(url, json.dumps(body).encode() if body is not None else None, HEAD, method='POST' if body is not None else 'GET')
    try:
        return json.loads(urllib.request.urlopen(req, timeout=120).read())
    except urllib.error.HTTPError as e:
        raise SystemExit(f'Atlas Cloud answered {e.code}: {e.read()[:300].decode("utf8", "replace")}')


def generate(body, file):
    """Submit a job, wait for it, and download its audio. Reused if the same request was made before."""
    if os.path.exists(file):
        return file
    d = call(API + '/generateAudio', body)
    d = d.get('data', d)
    start = time.time()
    while d.get('status') not in ('completed', 'succeeded', 'failed', 'error', 'canceled'):
        if time.time() - start > 900:
            raise SystemExit(f'Atlas Cloud job {d.get("id")} took too long.')
        time.sleep(3)
        d = call(f'{API}/prediction/{d["id"]}')
        d = d.get('data', d)
    if d['status'] not in ('completed', 'succeeded'):
        raise SystemExit(f'Atlas Cloud job {d.get("id")} {d["status"]}: {d.get("error")}')
    audio = urllib.request.urlopen(urllib.request.Request(d['outputs'][0], headers={'User-Agent': 'citeseal-demo/1.0'}), timeout=300).read()
    open(file, 'wb').write(audio)
    return file


def seconds(file):
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], capture_output=True, text=True, check=True).stdout)


def named(kind, body):
    return os.path.join(work, f'{kind}-{hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()[:12]}.wav')


length = seconds(src)
voice = []
for i, (start, text) in enumerate(LINES):
    body = {'model': 'minimax/speech-2.6-hd', 'text': text, 'voice': VOICE, 'format': 'wav', 'sample_rate': 44100, 'language_boost': 'English', 'speed': 1.0}
    file = generate(body, named('line', body))
    end = start + seconds(file)
    until = LINES[i + 1][0] if i + 1 < len(LINES) else length
    print(f'{start:6.1f}-{end:6.1f}  {text}')
    if end > until:
        raise SystemExit(f'Line {i + 1} ends at {end:.1f} s, after the next one starts at {until:.1f} s. Shorten it or move it.')
    voice.append((start, file))
music_body = {'model': 'minimax/music-3.0', 'prompt': MUSIC_PROMPT, 'is_instrumental': True, 'format': 'wav', 'sample_rate': 44100}
music = generate(music_body, named('music', music_body))
if seconds(music) < length:
    raise SystemExit('The music is shorter than the video. Delete it in the work folder to make another.')

inputs = ['-i', src, '-i', music]
parts = []
for i, (start, file) in enumerate(voice):
    inputs += ['-i', file]
    ms = int(start * 1000)
    parts.append(f'[{i + 2}:a]aformat=sample_rates=44100:channel_layouts=stereo,adelay={ms}|{ms}[v{i}]')
# The narration is evened out to -16 LUFS; the music sits about 17 dB under it and dips further while she speaks.
graph = ';'.join(parts) + ';' + ''.join(f'[v{i}]' for i in range(len(voice))) + \
    f'amix=inputs={len(voice)}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=7,asplit=2[vo][key];' + \
    f'[1:a]aformat=sample_rates=44100:channel_layouts=stereo,atrim=0:{length:.2f},afade=t=in:d=2,afade=t=out:st={length - 4:.2f}:d=4,volume=-17dB[bed];' + \
    '[bed][key]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=600[ducked];' + \
    '[vo][ducked]amix=inputs=2:normalize=0,alimiter=limit=0.89[a]'
subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', *inputs, '-filter_complex', graph, '-map', '0:v', '-map', '[a]', '-c:v', 'copy',
                '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-t', f'{length:.2f}', out], check=True)
print(out)
