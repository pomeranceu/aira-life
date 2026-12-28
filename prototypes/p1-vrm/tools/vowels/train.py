"""Trains src/lipsync/vowels.json (used by src/vowels.js): run in a folder with <voice>_<language>_<vowel><n>.pcm (24 kHz s16le),
words or sentences that hold only that one vowel (samples.py makes them). Prints the accuracy on voices left out of the training."""
import numpy as np,glob,os,json,sys
R=24000;N=720;H=240;F=1024;B=24
mel=lambda f:2595*np.log10(1+f/700); inv=lambda m:700*(10**(m/2595)-1)
ed=inv(np.linspace(mel(100),mel(6000),B+2)); fr=np.arange(F//2+1)*R/F
FB=np.array([np.maximum(0,np.minimum((fr-ed[i])/(ed[i+1]-ed[i]),(ed[i+2]-fr)/(ed[i+2]-ed[i+1]))) for i in range(B)])
D=np.array([[np.cos(np.pi*k*(b+.5)/B) for b in range(B)] for k in range(1,14)])
win=.5-.5*np.cos(2*np.pi*np.arange(N)/N)
def feat(x):
    n=(len(x)-N)//H+1
    fr=np.stack([x[i*H:i*H+N] for i in range(n)]); S=np.abs(np.fft.rfft(fr*win,F))**2
    return np.log(S@FB.T+1e-7)@D.T, 10*np.log10((fr**2).mean(1)+1e-10)
L='AEIOU'; data=[] # voice, word, X, y
def add(voice,v,x):
    X,db=feat(x); r=db-db.max(); y=np.full(len(r),-1); y[r>-8]=L.index(v); y[(r<-15)&(r>-34)]=5
    data.append((voice,v,X,y,r))
for f in sorted(glob.glob('*.pcm')):
    b=os.path.basename(f)[:-4]; vo,la,v=b.rsplit('_',2); x=np.fromfile(f,'<i2')/32768
    if len(x)>4000: add(vo+'_'+la,v[0],x)
vs=sorted({d[0] for d in data}); print(len(data),vs)
def fit(ds,hid=32,it=900,seed=0):
    rng=np.random.default_rng(seed); X=np.concatenate([d[2][d[3]>=0] for d in ds]); y=np.concatenate([d[3][d[3]>=0] for d in ds])
    m,s=X.mean(0),X.std(0); X=(X-m)/s; cw=len(y)/6/np.bincount(y,minlength=6)
    P=[rng.normal(0,.3,(X.shape[1],hid)),np.zeros(hid),rng.normal(0,.3,(hid,6)),np.zeros(6)]; M=[0*p for p in P];V=[0*p for p in P]; keep=np.ones(len(y),bool)
    for t in range(1,it+1):
        i=rng.integers(0,len(y),512); i=i[keep[i]]; xb=X[i]+rng.normal(0,.15,(len(i),X.shape[1])); h=np.tanh(xb@P[0]+P[1]); o=h@P[2]+P[3]; p=np.exp(o-o.max(1,keepdims=True)); p/=p.sum(1,keepdims=True)
        g=p.copy(); g[np.arange(len(i)),y[i]]-=1; g*=cw[y[i]][:,None]/len(i); gh=(g@P[2].T)*(1-h*h)
        G=[xb.T@gh+1e-3*P[0],gh.sum(0),h.T@g+1e-3*P[2],g.sum(0)]
        for k in range(4): M[k]=.9*M[k]+.1*G[k];V[k]=.999*V[k]+.001*G[k]**2;P[k]-=.01*(M[k]/(1-.9**t))/(np.sqrt(V[k]/(1-.999**t))+1e-8)
        if t==it//2: # loud consonants inside words carry the wrong label
            q=prob((m,s,P),X*s+m); keep=q[np.arange(len(y)),y]>.08
    return m,s,P
def prob(w,X):
    m,s,P=w; o=np.tanh((X-m)/s@P[0]+P[1])@P[2]+P[3]; p=np.exp(o-o.max(1,keepdims=True)); return p/p.sum(1,keepdims=True)
if __name__=='__main__':
    C=np.zeros((5,6),int); 
    for v in vs:
        w=fit([d for d in data if d[0]!=v]); fa=[];wa=[]
        for d in data:
            if d[0]!=v: continue
            p=prob(w,d[2]); n=d[3]; k=(n>=0)&(n<5); a=p[k].argmax(1); t=L.index(d[1]); fa+=list(a==t); np.add.at(C,(t,a),1); wa.append(p[k,:5].mean(0).argmax()==t)
        print(f'{v:32s} snimky {np.mean(fa):.2f} slova {np.mean(wa):.2f} ({len(wa)})')
    print('      '+'  '.join(L+'C')); print((C/C.sum(1,keepdims=True)).round(2))
    m,s,P=fit(data,it=2500); json.dump({'mean':m.round(4).tolist(),'std':s.round(4).tolist(),'w1':P[0].round(4).tolist(),'b1':P[1].round(4).tolist(),'w2':P[2].round(4).tolist(),'b2':P[3].round(4).tolist()},open('vowels.json','w'),separators=(',',':')); print(os.path.getsize('vowels.json'))
