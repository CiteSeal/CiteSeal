"""Cut the raw Playwright recording into a captioned walkthrough.

Usage: python3 edit.py FRAMES.json MARKS.json OUT.mp4 [--captions] (record.mjs writes the first two)
Also writes OUT.jpg, the poster the manual shows for the video.
'skip' marks are left out; 'cap' marks play at normal speed with their caption; 'fast' marks are sped up to about FAST_SECONDS.
"""
import json, subprocess, sys, os, tempfile

frames_path, marks_path, out = sys.argv[1:4]
# --captions burns each mark's text into the picture. Off by default: the narration says it.
CAPTIONS = '--captions' in sys.argv[4:]
frames = json.load(open(frames_path))
marks = json.load(open(marks_path))
base = frames[0]['ts']
for m in marks:
    m['t'] -= base

# Frames arrive only when the screen changes: turn them into a constant-rate video.
raw = os.path.join(os.path.dirname(out) or '.', 'raw.mp4')
ffc = os.path.join(os.path.dirname(out) or '.', 'frames.ffconcat')
end_ts = marks[-1]['t'] + base
with open(ffc, 'w') as f:
    f.write('ffconcat version 1.0\n')
    for i, fr in enumerate(frames):
        nxt = frames[i + 1]['ts'] if i + 1 < len(frames) else max(end_ts, fr['ts'] + 0.1)
        f.write(f"file '{fr['file']}'\nduration {max(nxt - fr['ts'], 0.001):.4f}\n")
    f.write(f"file '{frames[-1]['file']}'\n")
if not os.path.exists(raw):
    subprocess.run(['ffmpeg', '-y', '-f', 'concat', '-safe', '0', '-i', ffc, '-vf', 'fps=30,scale=1440:900',
                    '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', raw], check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
FONT = '/System/Library/Fonts/Supplemental/Arial.ttf'
FAST_SECONDS = 9
tmp = tempfile.mkdtemp(dir=os.path.dirname(out) or '.')

def run(*a):
    subprocess.run(a, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def textfile(s):
    p = os.path.join(tmp, f't{len(os.listdir(tmp))}.txt')
    open(p, 'w').write(s)
    return p

def caption(txt, size=30, y='h-110'):
    if not CAPTIONS:
        return 'null'
    return (f"drawtext=fontfile={FONT}:textfile={textfile(txt)}:fontsize={size}:fontcolor=white:"
            f"box=1:boxcolor=0x1b2a41@0.88:boxborderw=18:x=(w-text_w)/2:y={y}")

parts = []
# Title card
title = os.path.join(tmp, 'title.mp4')
run('ffmpeg', '-y', '-f', 'lavfi', '-i', 'color=c=0x1b2a41:s=1440x900:d=4:r=30',
    '-vf', ','.join([
        f"drawtext=fontfile={FONT}:textfile={textfile('Using CiteSeal')}:fontsize=72:fontcolor=white:x=(w-text_w)/2:y=330",
        f"drawtext=fontfile={FONT}:textfile={textfile('Case study: Students for Fair Admissions v. Harvard')}:fontsize=36:fontcolor=0xd0d8e4:x=(w-text_w)/2:y=440",
        f"drawtext=fontfile={FONT}:textfile={textfile('Public court records: the 2019 opinion and both expert reports')}:fontsize=26:fontcolor=0x9fb0c6:x=(w-text_w)/2:y=500",
    ]), '-c:v', 'libx264', '-pix_fmt', 'yuv420p', title)
parts.append(title)

for i, m in enumerate(marks[:-1]):
    start, end = m['t'], marks[i + 1]['t']
    dur = end - start
    if dur <= 0.05 or m['kind'] == 'skip':  # 'skip': a scene left out of this cut (set by hand in marks.json)
        continue
    p = os.path.join(tmp, f's{i:03}.mp4')
    if m['kind'] == 'fast' and dur > FAST_SECONDS * 1.5:
        speed = dur / FAST_SECONDS
        label = f"{m['text']}  ·  {round(dur)} s shown at {round(speed)}x"
        vf = f"setpts=PTS/{speed:.4f},fps=30,{caption(label)}"
    elif dur > 10:
        vf = f"setpts=PTS/{dur/8:.4f},fps=30,{caption(m['text'])}"
    else:
        vf = f"fps=30,{caption(m['text'])}"
    run('ffmpeg', '-y', '-ss', f'{start:.3f}', '-t', f'{dur:.3f}', '-i', raw, '-vf', vf, '-an',
        '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', p)
    parts.append(p)

lst = os.path.join(tmp, 'list.txt')
open(lst, 'w').write(''.join(f"file '{p}'\n" for p in parts))
run('ffmpeg', '-y', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', '-movflags', '+faststart', out)
# The picture shown before the video plays, and in its place where a video cannot play (GitHub): the title card.
poster = os.path.splitext(out)[0] + '.jpg'
run('ffmpeg', '-y', '-ss', '2', '-i', out, '-frames:v', '1', '-vf', 'scale=1440:900', '-q:v', '3', poster)
print(out)
print(poster)
