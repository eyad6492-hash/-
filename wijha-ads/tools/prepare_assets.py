"""Cuts the real product photos and the store logo out of their flat backgrounds. usage: python3 -I prepare_assets.py <site_img_dir> <out_dir>"""
import sys,glob
from PIL import Image,ImageDraw,ImageFilter
import numpy as np
src,out=sys.argv[1:3]
op=lambda k:Image.open(glob.glob(f'{src}/{k}*')[0]).convert('RGB')
# --- logo: colours untouched, only the flat cream paper is normalised to white (composited with multiply)
l=op('04194296').crop((170,340,740,620)); a=np.asarray(l).astype(float)
bg=np.median(a.reshape(-1,3),0); print('logo bg',bg)
n=np.clip(a/bg*1.012,0,1); n=np.where(n.min(2,keepdims=True)>.965,1,n)
Image.fromarray((n*255).astype('uint8')).resize((1710,840),3).save(out+'/logo.png')
def finish(im,al,box,name,s=4):
    im=im.crop(box); al=al.crop((box[0]*8,box[1]*8,box[2]*8,box[3]*8)) if al.size[0]>im.size[0]*4 else al.crop(box)
    W=(box[2]-box[0])*s,(box[3]-box[1])*s
    im=im.resize(W,3).filter(ImageFilter.UnsharpMask(3,90,2)); al=al.resize(W,3)
    im.putalpha(al); im.save(f'{out}/{name}.png'); print(name,im.size)
# --- S20 Pro (white backdrop): flood fill
p=op('58026b37'); m=p.copy()
for xy in [(100,300),(520,300),(350,100),(350,640),(205,120),(500,560)]: ImageDraw.floodfill(m,xy,(255,0,255),thresh=70)
mk=np.all(np.asarray(m)==(255,0,255),2); al=Image.fromarray(((~mk)*255).astype('uint8'))
al=al.filter(ImageFilter.MinFilter(3)).resize((al.size[0]*4,al.size[1]*4),3).filter(ImageFilter.GaussianBlur(3)).point(lambda v:max(0,min(255,int((v-128)*4+100)))).resize(al.size,1)
finish(p,al,(215,125,495,550),'s20pro')
# --- S20 (busy backdrop): hand-traced outline
q=op('adbb915e')
P=[(454,318),(455.2,311.5),(459,307.6),(500,300.6),(541,294),(545,293.6),(557,295),(560,298.7),(571,301),(574,305),(628,311.2),(631,310),(645,308.2),(657,309.8),(660,312),(661,318),(662.3,565),(662.3,611),(660,617.4),(647,620.8),(634,619),(575,625.4),(572,628.4),(561,630),(559,633.4),(548,636),(543,635.4),(500,629.2),(460,621),(455.6,617),(454.3,608)]
M=Image.new('L',(q.size[0]*8,q.size[1]*8)); ImageDraw.Draw(M).polygon([(x*8,y*8) for x,y in P],fill=255); M=M.filter(ImageFilter.GaussianBlur(4))
b=np.asarray(q).astype(float); g=b.mean(2,keepdims=True); 
b=g+(b-g)*.8; q=Image.fromarray(np.clip(b,0,255).astype('uint8'))
finish(q,M,(440,280,676,650),'s20')
