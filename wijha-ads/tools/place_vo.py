"""Fits a Darijat recording to its ad: python3 tools/place_vo.py v1 recording.mp3
Finds the pauses between the script's sentences, puts every sentence at its cue in timing.json, writes public/vo/<id>.wav.
Then: node tools/render.mjs v1   (music is ducked under the voice automatically)"""
import json,re,subprocess,sys,os
k,src=sys.argv[1:3]; V=json.load(open('src/timing.json'))[k]; cues=V['vo']
run=lambda a:subprocess.run(a,capture_output=True,text=True)
total=float(run(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',src]).stdout)
log=run(['ffmpeg','-hide_banner','-i',src,'-af','silencedetect=n=-38dB:d=0.12','-f','null','-']).stderr
a=[float(x) for x in re.findall(r'silence_start: (-?[\d.]+)',log)]; b=[float(x) for x in re.findall(r'silence_end: ([\d.]+)',log)]
sil=list(zip(a,b+[total]*(len(a)-len(b)))); start=sil[0][1] if sil and sil[0][0]<.05 else 0; end=sil[-1][0] if sil and sil[-1][1]>total-.05 else total
inner=[(x,y) for x,y in sil if x>start+.05 and y<end-.05]
w=[len(c[2]) for c in cues]; cuts=[]; pos=start
# each sentence break = the pause that best matches the text-length position, long pauses preferred
for i in range(len(cues)-1):
    want=start+(end-start)*sum(w[:i+1])/sum(w); left=len(cues)-2-i
    cand=[p for p in inner if p[0]>pos]; cand=cand[:len(cand)-left] if left else cand
    if not cand: sys.exit(f'only {len(inner)} pauses found; export the sentences with a clear pause between them')
    c=min(cand,key=lambda p:abs((p[0]+p[1])/2-want)-1.5*(p[1]-p[0])); cuts.append(c); pos=c[1]
seg=[]; s=start
for c in cuts: seg.append((s,c[0]+.06)); s=c[1]-.04
seg.append((s,end)); f=[]; 
for i,((s,e),(t0,t1,_)) in enumerate(zip(seg,cues)):
    r=max(1,(e-s)/(t1-t0)); print(f'{i+1}: {e-s:.2f}s -> {t0}s  speed x{r:.2f}'+('  <- too fast, regenerate faster or shorten' if r>1.25 else ''))
    f.append(f'[0:a]atrim={max(0,s)}:{e},asetpts=PTS-STARTPTS,atempo={min(r,2):.4f},adelay={int(t0*1000)}:all=1[a{i}]')
os.makedirs('public/vo',exist_ok=True)
f.append(''.join(f'[a{i}]' for i in range(len(seg)))+f'amix={len(seg)}:normalize=0,highpass=f=80,acompressor=threshold=-20dB:ratio=3,apad=whole_dur={V["dur"]},atrim=0:{V["dur"]},loudnorm=I=-15:TP=-1.5:LRA=7[o]')
r=run(['ffmpeg','-v','error','-y','-i',src,'-filter_complex',';'.join(f),'-map','[o]','-ar','48000',f'public/vo/{k}.wav']); print(r.stderr or 'ok -> public/vo/'+k+'.wav')
