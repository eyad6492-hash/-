"""Original score + synced SFX for each ad, synthesised from scratch (no samples, no licensing).
Writes public/audio/<id>_full.wav (no voice-over) and <id>_bed.wav (ducked under the voice-over windows)."""
import json,os,sys,subprocess,numpy as np
from scipy.signal import butter,sosfilt,fftconvolve
SR=48000; T=json.load(open('src/timing.json')); rng=np.random.default_rng(7)
def flt(x,f,k='low',o=2): return sosfilt(butter(o,np.clip(np.array(f),20,SR*.45),k,fs=SR,output='sos'),x)
def tt(d): return np.arange(int(d*SR))/SR
def env(d,a=.005,r=None): t=tt(d); return np.minimum(1,t/a)*np.exp(-t/(r or d/4))*np.clip((d-t)/.01,0,1)
nz=lambda d:rng.standard_normal(int(d*SR)); m2f=lambda m:440*2**((m-69)/12)
def saw(f,d,det=0): t=tt(d); return sum(2*((t*f*(1+x)+rng.random())%1)-1 for x in ([0] if not det else [-det,0,det]))/(3 if det else 1)
def chirp(f0,f1,d,c=8): t=tt(d); f=f1+(f0-f1)*np.exp(-t*c); return np.sin(2*np.pi*np.cumsum(f)/SR)
kick=lambda:np.tanh(2*chirp(170,44,.42,28)*env(.42,.001,.13))
clap=lambda:flt(nz(.25),[900,6000],'band')*(env(.25,.001,.05)+np.roll(env(.25,.001,.02),500)*.7)
hat=lambda d=.06:flt(nz(d),8000,'high')*env(d,.001,d/4)
def pad(ms,d,cut=900): 
    x=sum(saw(m2f(m),d,.006) for m in ms)/len(ms); t=tt(d); return flt(x,cut)*np.minimum(1,t/.4)*np.clip((d-t)/.4,0,1)
def pluck(m,d=.5,br=3500): t=tt(d); f=m2f(m); return flt(np.sin(2*np.pi*f*t)+.5*np.sin(4*np.pi*f*t)*np.exp(-t*9)+.25*saw(f,d)*np.exp(-t*14),br)*env(d,.003,d/3.5)
def bass(m,d,cut=420): return np.tanh(1.7*flt(saw(m2f(m),d)+np.sin(2*np.pi*m2f(m)*tt(d)),cut)*env(d,.006,d*.6))
class Mix:
    def __init__(s,d): s.x=np.zeros((int((d+3)*SR),2)); s.n=int(d*SR)
    def add(s,a,t,g=1,p=0):
        i=int(t*SR)
        if i<0 or i>=len(s.x): return
        a=a[:len(s.x)-i]; s.x[i:i+len(a),0]+=a*g*min(1,1-p); s.x[i:i+len(a),1]+=a*g*min(1,1+p)
def verb(x,d=1.8,w=.22):
    out=x.copy()
    for c in (0,1): ir=flt(nz(d),5000)*np.exp(-tt(d)*4/d); ir/=np.sqrt((ir**2).sum()); out[:,c]+=w*fftconvolve(x[:,c],ir)[:len(x)]
    return out
# ---------- SFX
def sfx(k):
    if k=='rumble': return flt(nz(1.6),120)*np.linspace(.2,1,int(1.6*SR))**2*3
    if k in('slam','boom'):
        d=1.1 if k=='slam' else 2.2; return np.tanh(2.2*chirp(150,32,d,14)*env(d,.001,d/4))+.5*flt(nz(d),2600)*env(d,.001,.07)
    if k=='burn': return flt(nz(1.2),[700,5000],'band')*np.sin(np.pi*np.linspace(0,1,int(1.2*SR)))*(.5+.5*(rng.random(int(1.2*SR))>.4))*.6
    if k in('whoosh','whip','swipe'):
        d={'whoosh':.7,'whip':.35,'swipe':.42}[k]; n=int(d*SR); u=np.linspace(0,1,n); a,b=flt(nz(d),[300,1200],'band'),flt(nz(d),[1500,7000],'band'); return (a*(1-u)+b*u)*np.sin(np.pi*u**1.4)**2*1.5
    if k=='tick': return flt(nz(.05),[2500,6000],'band')*env(.05,.0005,.008)*1.6+np.pad(np.sin(2*np.pi*1900*tt(.03))*env(.03,.001,.007),(0,int(.02*SR)))*.5
    if k in('riser','riser_s'): d=.9 if k=='riser' else .75; u=np.linspace(0,1,int(d*SR)); return (flt(nz(d),[800,9000],'band')*.5+np.sin(2*np.pi*np.cumsum(200+1400*u**2)/SR)*.25)*u**2.2
    if k in('shine','logo'):
        d=1.8; o=np.zeros(int(d*SR)); ns=[88,91,95,100] if k=='shine' else [74,78,81,86]
        for i,m in enumerate(ns): a=np.sin(2*np.pi*m2f(m)*tt(d-.3))*env(d-.3,.004,.4); j=int(i*.06*SR); o[j:j+len(a)]+=a*.3
        return o
    if k=='ping': d=.9; return (np.sin(2*np.pi*1318.5*tt(d))+.4*np.sin(2*np.pi*2637*tt(d)))*env(d,.002,.16)*.55
    if k=='sonar': d=1.4; return np.sin(2*np.pi*880*tt(d))*env(d,.004,.35)*.6
    if k=='pop': return chirp(300,950,.12,-9 if 0 else 20)[::-1]*env(.12,.002,.04)*.9
    if k=='poof': return flt(nz(.35),[400,4500],'band')*env(.35,.002,.07)*1.3+chirp(900,140,.35,16)*env(.35,.001,.07)*.7
    if k=='buzz': return np.sign(np.sin(2*np.pi*118*tt(.32)))*.22*np.clip((.32-tt(.32))/.02,0,1)
    if k=='clank': d=.9; return sum(np.sin(2*np.pi*f*tt(d))*env(d,.001,r) for f,r in((523,.16),(1187,.12),(1930,.08),(3110,.05)))*.33+np.tanh(2*chirp(140,45,d,20)*env(d,.001,.12))
G=dict(tick=.35,ping=.33,sonar=.35,pop=.45,shine=.4,logo=.5,whoosh=.5,whip=.6,swipe=.4,slam=.75,boom=.85,rumble=.45,burn=.45,riser=.5,riser_s=.4,poof=.5,buzz=.6,clank=.7)
# ---------- music
def grid(a,b,step):
    i=0
    while a+i*step<b-.02: yield i,a+i*step; i+=1
def m1(M,D):  # thriller -> resolve, D minor
    M.add(pad([38,45,50],6.4,260),0,.5); M.add(pad([62,65,69],5,700),1.4,.14)
    for i,t in grid(0,6,.68): M.add(kick(),t,.45); M.add(kick(),t+.17,.25)
    b=60/104; pr=[[38,57,62,65],[34,53,58,62],[41,57,60,65],[36,55,60,64]]
    for i,t in grid(6.1,18.7,b*4): c=pr[i%4]; M.add(pad([c[0]+12]+c[1:],b*4+.3,1100+i*150),t,.34)
    for i,t in grid(6.1,18.7,b/2):
        c=pr[(i//8)%4]; M.add(bass(c[0],b/2),t,.26); M.add(pluck(c[1+i%3]+12,.4),t,.14,.3*(-1)**i)
        if i%2==0: M.add(kick(),t,.55 if i%4==0 else .3)
        if i%8==4: M.add(clap(),t,.35)
        if t>9.7: M.add(hat(),t+b/4,.16,.2)
    M.add(pad([38,57,62,66,69],D-18.4,1800),18.7,.42)
    for i,t in grid(18.7,D-.8,b): M.add(pluck([74,78,81,78][i%4],.8),t,.16)
def m2(M,D):  # sneaky spy groove, A minor
    b=60/112; ln=[45,None,45,48,None,45,43,None,45,None,45,51,50,None,48,43]
    for i,t in grid(0,18.8,b/2):
        if ln[i%16]: M.add(pluck(ln[i%16],.35,1400),t,.62); M.add(bass(ln[i%16]-12,.25),t,.24)
        sw=.035 if i%2 else 0
        M.add(hat(.04),t+sw,.13,.3)
        if t>3 and i%4==2: M.add(clap()*.8,t,.2,-.2)
        if (t>7.4 or t<.1) and i%4==0: M.add(kick(),t,.5)
        if i%16 in(6,7,14) and t>1: M.add(pluck([69,72,75][(i//2)%3],.5),t+sw,.15,.4)
    for i,t in grid(0,18.8,b*8): M.add(pad([57,60,64,67 if i%2 else 66],b*8,650),t,.17)
    M.add(pad([33+12,57,61,64,68],D-18.4,1700),18.8,.4)
    for i,t in grid(18.8,D-.8,b): M.add(pluck([69,73,76,80][i%4],.8),t,.18)
def m3(M,D):  # hard-cut drums, G minor
    b=60/126; pr=[43,43,39,41]
    for i,t in grid(0,17.3,b/2):
        br=2.6<t<5.2; r=pr[(i//16)%4]
        if i%2==0 and not br: M.add(kick(),t,.62)
        if i%4==2: M.add(clap(),t,.42)
        M.add(hat(),t+b/4,.15,.25); M.add(hat(.03),t,.09,-.25)
        if i%2 or br: M.add(bass(r-12,b/2,650),t,.36)
        if t>5.2 and i%8 in(0,3,6): M.add(pluck(r+24+[0,3,7][i%3],.35,5000),t,.24,.3)
        if t>5.2 and i%8 in(0,3,6): M.add(pad([r+12,r+19,r+24],.24,2400),t,.2)
    M.add(pad([43,55,59,62,67],D-17,2200),17.3,.4)
    for i,t in grid(17.3,D-.8,b): M.add(kick(),t,.4); M.add(pluck([67,71,74,79][i%4],.6),t,.2)
def m4(M,D):  # warm, unhurried, F major
    b=60/96; pr=[[41,57,60,64],[38,53,57,60],[34,50,57,62],[36,52,55,62]]
    M.add(pad([41,53],3.6,300),0,.4)
    for i,t in grid(3.3,18.8,b*4): M.add(pad(pr[i%4],b*4+.5,1300),t,.34)
    for i,t in grid(3.3,18.8,b/2):
        c=pr[(i//8)%4]; M.add(pluck([c[1],c[2],c[3],c[2]+12][i%4]+12,.7),t,.2,.35*(-1)**i)
        if i%4==0: M.add(bass(c[0],b*1.2,300),t,.3)
        if t>7.4:
            if i%4==0: M.add(kick(),t,.45)
            if i%4==2: M.add(clap()*.7,t,.2)
            M.add(hat(.05),t+b/4,.1,.2)
    M.add(pad([41,53,57,60,64,67],D-18.4,1800),18.8,.42)
    for i,t in grid(18.8,D-.8,b): M.add(pluck([77,81,84,88][i%4],.9),t,.18)
os.makedirs('public/audio',exist_ok=True)
def out(x,name,lufs):
    import wave; x=np.tanh(x/np.abs(x).max()*1.15); tmp=f'public/audio/.{name}.tmp.wav'
    with wave.open(tmp,'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((x*32000).astype('<i2').tobytes())
    subprocess.run(['ffmpeg','-v','error','-y','-i',tmp,'-af',f'loudnorm=I={lufs}:TP=-1.5:LRA=9','-ar','48000',f'public/audio/{name}.wav'],check=True); os.remove(tmp)
for k,f in dict(v1=m1,v2=m2,v3=m3,v4=m4).items():
    if len(sys.argv)>1 and k not in sys.argv[1:]: continue
    v=T[k]; D=v['dur']; mu,fx=Mix(D),Mix(D); f(mu,D)
    for t,n in v['sfx']: fx.add(sfx(n),t,G[n])
    m,s=verb(mu.x)[:mu.n],verb(fx.x,1.4,.18)[:mu.n]; t=np.arange(mu.n)/SR; fade=np.clip((D-t)/.7,0,1)[:,None]; m*=fade; s*=fade
    m/=np.sqrt((m**2).mean())/.1
    duck=np.ones(mu.n)
    for a,b,_ in v['vo']: duck=np.minimum(duck,1-.62*np.clip(np.minimum((t-a+.12)/.12,(b+.2-t)/.25),0,1))
    out(m+s*.55,k+'_full',-14); out(m*duck[:,None]+s*.4,k+'_bed',-22); print(k)
