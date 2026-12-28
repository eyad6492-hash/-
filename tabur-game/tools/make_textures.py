"""Builds the box textures and logo from the original Tabur photos in source/.
Every printed element is taken from the photo; only lighting is evened out."""
import numpy as np, cv2, os
R=os.path.join(os.path.dirname(__file__),'..'); im=cv2.imread(R+'/source/box-photo.png'); OUT=R+'/public/img/'
def rect(q,w,h):
    M=cv2.getPerspectiveTransform(np.float32(q),np.float32([[0,0],[w,0],[w,h],[0,h]]))
    return cv2.warpPerspective(im,M,(w,h),flags=cv2.INTER_CUBIC).astype(np.float32)
def teal(a):
    h=cv2.cvtColor(np.clip(a,0,255).astype(np.uint8),cv2.COLOR_BGR2HSV)
    return ((h[...,0]>80)&(h[...,0]<100)&(h[...,1]>60)).astype(np.float32)
def poly(a,m,deg=2):
    H,W=m.shape; y,x=np.mgrid[0:H,0:W].astype(np.float32); x=x/W*2-1; y=y/H*2-1
    B=np.stack([x**i*y**j for i in range(deg+1) for j in range(deg+1-i)],-1)
    s=m>.5; idx=np.flatnonzero(s.ravel())[::37]; X=B.reshape(-1,B.shape[-1])[idx]
    out=np.zeros_like(a)
    for c in range(3):
        k,*_=np.linalg.lstsq(X,a[...,c].ravel()[idx],rcond=None); out[...,c]=B@k
    return out
top=rect([[59,337],[531,193],[808,434],[290,605]],1024,1024)
m=teal(top); il=poly(top,m); T=np.array([204,206,140],np.float32) # BGR brand teal as photographed
lum=(il/il.mean((0,1)))
top=np.clip(top/lum*(T/il.mean((0,1))*.75+.25),0,255)
base=np.median(top[m>.5],axis=0); print('teal',base)
cv2.imwrite(OUT+'box-top.jpg',top,[1,90])
# fronts: even out sideways lighting, keep the soft light on the top lip
D=[]
for q in ([[361,697],[873,511],[872,602],[368,790]],[[438,877],[952,686],[947,774],[443,970]],[[485,1023],[995,828],[987,909],[486,1114]]):
    a=rect(q,1024,216); m=teal(a); m[:, 440:600]=0
    il=poly(a,m,2); prof=il.mean(1,keepdims=True); a=a/il*prof; a=a/prof.mean((0,1))*base
    m=teal(a); D.append(a)
prof=[np.median(a,axis=1,keepdims=True) for a in D]; avg=sum(prof)/3
D=[np.clip(a/p*(avg*.6+base*.4),0,255) for a,p in zip(D,prof)]
for a in D:
    for x0,x1 in((0,14),(1004,1024)):      # torn photo edges -> plain board
        a[:,x0:x1]=np.median(a[:,(20 if x0==0 else 980):(40 if x0==0 else 1000)],axis=1,keepdims=True)
    a[-8:]=a[-14:-13]; a[:3]=a[4:5]
gap=np.repeat((base*.33)[None,None],1024,1).repeat(7,0)
front=np.vstack([gap[:5],D[0],gap,D[1],gap,D[2],gap[:5]]); print(front.shape)
cv2.imwrite(OUT+'box-front.jpg',cv2.resize(front,(1024,680)),[1,92])
# side: motion-soft in the photo, so lift the white print as a mask onto even board
s=rect([[54,340],[284,612],[311,908],[86,622]],1024,680)
g=s.mean(2); bg=cv2.medianBlur(np.clip(g,0,255).astype(np.uint8),201).astype(np.float32); d=cv2.GaussianBlur(g-bg,(0,0),1.1)
k=np.zeros_like(d); x0,x1,y0,y1=335,680,212,480; k[y0:y1,x0:x1]=np.clip((d[y0:y1,x0:x1]-17)/34,0,1)
n,l,st,_=cv2.connectedComponentsWithStats((k>.25).astype(np.uint8))
for i in range(1,n):
    if st[i,4]<45 or st[i,2]>335 or st[i,3]>230: k[l==i]=0
side=np.repeat(np.repeat(base[None,None],680,0),1024,1).copy(); W=np.array([236,240,232],np.float32)
for x in np.arange(150,1024,171): cv2.line(side,(int(x),0),(int(x),680),(base*.6+W*.4).tolist(),2,cv2.LINE_AA)
for y in np.arange(163,680,160): cv2.line(side,(0,int(y)),(1024,int(y)),(base*.6+W*.4).tolist(),2,cv2.LINE_AA)
side=side*(1-k[...,None])+W*k[...,None]
cv2.imwrite(OUT+'box-side.jpg',side,[1,92])
# logo and tagline pill from the banner, as crisp alpha masks
b=cv2.imread(R+'/source/banner.png').astype(np.float32)
def mask(x0,y0,x1,y1,ink,paper,name,rgb,z=6):
    a=b[y0:y1,x0:x1]; v=ink-paper; t=((a-paper)@v)/(v@v)
    t=cv2.resize(t.astype(np.float32),None,fx=z,fy=z,interpolation=cv2.INTER_CUBIC); t=cv2.GaussianBlur(t,(0,0),z*.95)
    t=np.clip((t-.5)*3.2+.5,0,1); n,l,st,_=cv2.connectedComponentsWithStats((t>.4).astype(np.uint8))
    for i in range(1,n):
        if st[i,4]<z*z*9: t[l==i]=0
    t[(cv2.dilate((t>.4).astype(np.uint8),np.ones((9,9)))==0)]=0
    ys,xs=np.nonzero(t>.1); t=t[ys.min():ys.max()+1,xs.min():xs.max()+1]
    o=np.zeros(t.shape+(4,),np.uint8); o[...,:3]=rgb; o[...,3]=t*255; cv2.imwrite(OUT+name,o); print(name,o.shape)
ink=np.array([172,168,121],np.float32); wh=np.array([255,255,255],np.float32); print('ink',b[int(20+345/2.34)%540, 60])
mask(46,34,286,147,ink,wh,'logo.png',(30,48,74))
