"""Word samples for train.py from the local voices (8766 Pocket, 8768 anime): python samples.py <anime voice> ..., in an empty folder."""
import json,urllib.request,sys,os,concurrent.futures as cf
CS={'A':['máma','táta','kafka','sláva','zahrada','dalša','baba'],'E':['mele','nese','veze','celé','lepé','šestého','děvče'],'I':['míří','líbí','vidí','prší','cizí','bílý','sýrý'],'O':['mocho','kolo','okolo','slovo','dobro','potom','modro'],'U':['ruku','kuru','bubu','hudbu','mučudu','sluchu','duhu']}
EN={'A':['father','mama','hot dog','drama','calm'],'E':['ten','red bed','seven','yes','better'],'I':['see me','teen','we need','sleepy','please'],'O':['more','door','four','saw','store'],'U':['moon','boot','soup','you too','blue']}
def go(port,voice,lang,v,w,i):
    out=f'{voice}_{lang}_{v}{i}.pcm'
    if os.path.exists(out): return
    b=json.dumps({"input":w+'.',"voice":voice,"response_format":"pcm","language":lang}).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{port}/v1/audio/speech',b,{'Content-Type':'application/json'}),timeout=40) as r:
            d=r.read(); rate=r.headers.get('X-Audio-Sample-Rate'); open(out,'wb').write(d)
            if rate!='24000': print(out,rate)
    except Exception as e: print(out,e)
def run(port,voices,lang,words):
    for vo in voices:
        for v,ws in words.items():
            for i,w in enumerate(ws): go(port,vo,lang,v,w,i)
with cf.ThreadPoolExecutor(2) as ex:
    ex.submit(run,8766,['aira-female-reference','anna','azelma','eve','jane'],'cs',CS)
    if len(sys.argv)>1: ex.submit(run,8768,sys.argv[1:],'en',EN)
print(len([f for f in os.listdir() if f.endswith('.pcm')]))
